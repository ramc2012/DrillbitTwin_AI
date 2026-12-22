from sqlalchemy import create_engine, text
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker
import os

# Default to the docker service name 'postgres'
# Connection string: postgresql://user:password@host:port/dbname
SQLALCHEMY_DATABASE_URL = os.getenv("DATABASE_URL")

if not SQLALCHEMY_DATABASE_URL:
    # Build from components if partials exist, otherwise fail
    user = os.getenv("POSTGRES_USER")
    password = os.getenv("POSTGRES_PASSWORD")
    db = os.getenv("POSTGRES_DB", "rig_manager")
    host = os.getenv("POSTGRES_HOST", "postgres")
    port = os.getenv("POSTGRES_PORT", "5432")
    
    if user and password:
        SQLALCHEMY_DATABASE_URL = f"postgresql://{user}:{password}@{host}:{port}/{db}"
    else:
        raise RuntimeError(
            "DATABASE_URL or POSTGRES_USER/PASSWORD environment variables must be set. "
            "Insecure defaults have been removed for safety."
        )

# If running locally (not in docker) efficiently, we might need localhost
# SQLALCHEMY_DATABASE_URL = "postgresql://admin:password123@localhost:5432/rig_manager"

# Name the driver this application ships. SQLAlchemy 2.1 changed what a plain postgresql:// address means (psycopg 3,
# which is not installed), so without this a newer SQLAlchemy cannot connect at all.
if SQLALCHEMY_DATABASE_URL.startswith("postgresql://"):
    SQLALCHEMY_DATABASE_URL = "postgresql+psycopg2://" + SQLALCHEMY_DATABASE_URL[len("postgresql://"):]

# Check a pooled connection before use: after a database restart the old ones are dead.
engine = create_engine(SQLALCHEMY_DATABASE_URL, pool_pre_ping=True)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()

def ensure_well_gto_schema():
    """Add the two Well reference columns for existing PostgreSQL deployments."""
    with engine.begin() as connection:
        if engine.dialect.name == "postgresql":
            connection.execute(text("ALTER TABLE wells ADD COLUMN IF NOT EXISTS rig_id VARCHAR"))
            connection.execute(text("ALTER TABLE wells ADD COLUMN IF NOT EXISTS planned_td FLOAT"))
            connection.execute(text("ALTER TABLE wells ADD COLUMN IF NOT EXISTS active_gto_id INTEGER"))


# Columns the power pack work adds. (name as written in DDL, type, plain column name)
POWER_PLANT_COLUMNS = {
    "modbus_registers": (
        ('"offset"', "FLOAT DEFAULT 0.0", "offset"),
        ("raw_min", "FLOAT", "raw_min"),
        ("raw_max", "FLOAT", "raw_max"),
    ),
    "modbus_devices": (
        ("poll_interval", "VARCHAR", "poll_interval"),
        ("generator_slot", "VARCHAR", "generator_slot"),
    ),
    "generator_runtime_totals": (
        ("last_power_kw", "FLOAT DEFAULT 0.0", "last_power_kw"),
        ("counter_energy_kwh", "FLOAT DEFAULT 0.0", "counter_energy_kwh"),
        ("last_energy_counter", "FLOAT", "last_energy_counter"),
        ("counter_resets", "INTEGER DEFAULT 0", "counter_resets"),
        ("counter_rollovers", "INTEGER DEFAULT 0", "counter_rollovers"),
        ("starts", "INTEGER DEFAULT 0", "starts"),
        ("pending_state", "VARCHAR", "pending_state"),
        ("pending_since", "TIMESTAMP", "pending_since"),
    ),
}


def ensure_power_plant_schema():
    """Add the power pack columns to a database that predates them.

    Additive only: existing rows keep offset 0.0 and no generator slot, so every device that is
    configured today behaves exactly as before.

    Two things make this careful rather than a plain list of ALTERs.

    It runs from more than one entry point. The launcher writes the collector configuration in a
    short-lived process of its own before the backend starts, and that process reads the device
    table through the same models, so the columns have to be in place by then. It therefore has to
    be safe to call when the analytics tables have not been created yet, which is why each table
    is checked for before it is altered.

    It also runs on every save of a device, through the collector sync. ALTER TABLE ... ADD COLUMN
    IF NOT EXISTS still takes an ACCESS EXCLUSIVE lock even when it adds nothing, and that lock
    queues behind any open read of the table - the device status probe holds one while it waits on
    a controller that is not answering - and every later query then queues behind the ALTER until
    the connection pool is empty. So the columns are checked with a plain read first, and no lock
    is taken at all unless something is genuinely missing.
    """
    if engine.dialect.name != "postgresql":
        return
    names = ", ".join(f"'{table}'" for table in POWER_PLANT_COLUMNS)
    with engine.connect() as connection:
        rows = connection.execute(text(
            "SELECT table_name, column_name FROM information_schema.columns "
            f"WHERE table_schema = 'public' AND table_name IN ({names})"
        )).all()
    existing = {(row[0], row[1]) for row in rows}
    tables_present = {row[0] for row in rows}

    missing = {}
    for table, definitions in POWER_PLANT_COLUMNS.items():
        if table not in tables_present:
            continue                       # created later by the application's own table setup
        absent = [(ddl_name, kind) for ddl_name, kind, plain in definitions
                  if (table, plain) not in existing]
        if absent:
            missing[table] = absent
    if not missing:
        return                             # nothing to do, and no lock taken

    with engine.begin() as connection:
        for table, absent in missing.items():
            for column, kind in absent:
                connection.execute(text(
                    f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {column} {kind}"))
        if "modbus_registers" in missing:
            connection.execute(text(
                'UPDATE modbus_registers SET "offset" = 0.0 WHERE "offset" IS NULL'))
        if "modbus_devices" in missing:
            connection.execute(text(
                "CREATE INDEX IF NOT EXISTS ix_modbus_devices_generator_slot "
                "ON modbus_devices (generator_slot)"))


TELEMETRY_MEASUREMENTS = ("modbus", "realtime_drilling", "witsml")


def ensure_timescale_schema(require_extension=None):
    """Create the telemetry hypertables used by Telegraf and analytics queries."""
    if engine.dialect.name != "postgresql":
        return False

    if require_extension is None:
        require_extension = os.getenv("TIMESCALE_REQUIRED", "true").lower() == "true"

    extension_ready = False
    try:
        with engine.begin() as connection:
            connection.execute(text("CREATE EXTENSION IF NOT EXISTS timescaledb"))
        extension_ready = True
    except Exception:
        if require_extension:
            raise RuntimeError(
                "TimescaleDB extension is required but is not installed or preloaded."
            )

    with engine.begin() as connection:
        connection.execute(text("CREATE SCHEMA IF NOT EXISTS telemetry"))
        for measurement in TELEMETRY_MEASUREMENTS:
            connection.execute(text(f'''CREATE TABLE IF NOT EXISTS telemetry.{measurement} (
                time TIMESTAMPTZ NOT NULL,
                tags JSONB NOT NULL DEFAULT '{{}}'::jsonb,
                fields JSONB NOT NULL DEFAULT '{{}}'::jsonb
            )'''))
            connection.execute(text(
                f"CREATE INDEX IF NOT EXISTS ix_{measurement}_time "
                f"ON telemetry.{measurement} (time DESC)"
            ))
            connection.execute(text(
                f"CREATE INDEX IF NOT EXISTS ix_{measurement}_device "
                f"ON telemetry.{measurement} ((tags->>'device_name'), time DESC)"
            ))
            if extension_ready:
                connection.execute(text(
                    f"SELECT create_hypertable('telemetry.{measurement}', "
                    "'time', if_not_exists => TRUE, migrate_data => TRUE)"
                ))
    return extension_ready

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
