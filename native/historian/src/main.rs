mod reduce;

use postgres::{Client, NoTls};
use reduce::{averages, envelopes, Sample};
use serde::Deserialize;
use serde_json::{json, Value};
use std::env;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::time::SystemTime;

#[derive(Deserialize)]
struct Query {
    start: f64,
    stop: f64,
    fields: Vec<String>,
    bucket: i64,
    mode: String,
}

fn database_url() -> String {
    let raw = env::var("DATABASE_URL").unwrap_or_else(|_| "postgresql://lume@127.0.0.1:5432/rig_manager".to_string());
    raw.replace("postgresql+psycopg2://", "postgresql://")
        .replace("postgresql+psycopg://", "postgresql://")
}

fn samples_ready(client: &mut Client) -> bool {
    client
        .query_opt(
            "SELECT COALESCE(bool_and(ready), FALSE) FROM telemetry.sample_state",
            &[],
        )
        .ok()
        .flatten()
        .and_then(|row| row.get::<_, Option<bool>>(0))
        .unwrap_or(false)
}

fn load_samples(client: &mut Client, query: &Query) -> Result<Vec<Sample>, String> {
    let start = SystemTime::UNIX_EPOCH + std::time::Duration::from_secs_f64(query.start.max(0.0));
    let stop = SystemTime::UNIX_EPOCH + std::time::Duration::from_secs_f64(query.stop.max(0.0));
    let fields = query.fields.clone();
    let mut samples = Vec::new();
    if samples_ready(client) {
        let rows = client
            .query(
                "SELECT EXTRACT(EPOCH FROM time)::float8, field, value \
                 FROM telemetry.sample \
                 WHERE measurement = 'modbus' AND time >= $1 AND time <= $2 \
                   AND field = ANY($3) AND value IS NOT NULL \
                 ORDER BY time",
                &[&start, &stop, &fields],
            )
            .map_err(|err| err.to_string())?;
        for row in rows {
            samples.push(Sample {
                t: row.get(0),
                field: row.get(1),
                value: row.get(2),
            });
        }
        return Ok(samples);
    }
    let rows = client
        .query(
            "SELECT EXTRACT(EPOCH FROM time)::float8, fields \
             FROM telemetry.modbus WHERE time >= $1 AND time <= $2 ORDER BY time",
            &[&start, &stop],
        )
        .map_err(|err| err.to_string())?;
    let wanted: std::collections::HashSet<String> = fields.into_iter().collect();
    for row in rows {
        let t: f64 = row.get(0);
        let fields_json: serde_json::Value = row.get(1);
        if let Some(map) = fields_json.as_object() {
            for (field, value) in map {
                if !wanted.is_empty() && !wanted.contains(field) {
                    continue;
                }
                if let Some(number) = value.as_f64().or_else(|| value.as_str().and_then(|text| text.parse().ok())) {
                    samples.push(Sample { t, field: field.clone(), value: number });
                }
            }
        }
    }
    Ok(samples)
}

fn discrete_fields() -> Vec<String> {
    [
        "SLIPS_STAT", "SLIPS_STAT_RAW", "SlipsStatus", "activity", "RigActivity", "RIG_ACTIVITY",
        "Rig_Activity", "RIG ACTIVITY", "OperationMode", "STROKES1", "Strokes1", "PumpStrokes1",
        "STROKES2", "Strokes2", "PumpStrokes2", "TOT_STRK", "TotalStrokes",
    ]
    .iter()
    .map(|name| name.to_string())
    .collect()
}

fn handle_reduce(body: &str) -> Result<Value, String> {
    let query: Query = serde_json::from_str(body).map_err(|err| err.to_string())?;
    if query.stop <= query.start {
        return Err("start must be before stop".to_string());
    }
    let mut client = Client::connect(&database_url(), NoTls).map_err(|err| err.to_string())?;
    let samples = load_samples(&mut client, &query)?;
    match query.mode.as_str() {
        "average" => {
            let rows = averages(&samples, query.bucket, &discrete_fields());
            Ok(json!({
                "rows": rows.iter().map(|row| json!({
                    "bucket": row.bucket, "field": row.field, "value": row.value
                })).collect::<Vec<_>>()
            }))
        }
        "envelope" => {
            let rows = envelopes(&samples, query.bucket.max(1));
            Ok(json!({
                "rows": rows.iter().map(|row| json!({
                    "bucket": row.bucket, "field": row.field,
                    "vmin": row.vmin, "tmin": row.tmin, "vmax": row.vmax, "tmax": row.tmax,
                    "vlast": row.vlast, "n": row.n
                })).collect::<Vec<_>>()
            }))
        }
        "raw" => Ok(json!({
            "rows": samples.iter().map(|sample| json!({
                "t": sample.t, "field": sample.field, "value": sample.value
            })).collect::<Vec<_>>()
        })),
        _ => Err("mode must be average, envelope, or raw".to_string()),
    }
}

fn write_response(stream: &mut TcpStream, status: &str, body: &str) {
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes());
}

fn read_request(stream: &mut TcpStream) -> Option<(String, String)> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    loop {
        let n = stream.read(&mut chunk).ok()?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
        if buf.windows(4).any(|window| window == b"\r\n\r\n") {
            break;
        }
        if buf.len() > 1_000_000 {
            return None;
        }
    }
    let text = String::from_utf8_lossy(&buf);
    let (head, rest) = text.split_once("\r\n\r\n")?;
    let mut lines = head.lines();
    let request_line = lines.next()?.to_string();
    let mut length = 0usize;
    for line in lines {
        if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
            length = value.trim().parse().unwrap_or(0);
        }
    }
    let mut body = rest.as_bytes().to_vec();
    while body.len() < length {
        let n = stream.read(&mut chunk).ok()?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&chunk[..n]);
    }
    body.truncate(length);
    Some((request_line, String::from_utf8_lossy(&body).to_string()))
}

fn serve(stream: &mut TcpStream) {
    let Some((request_line, body)) = read_request(stream) else {
        write_response(stream, "400 Bad Request", "{\"error\":\"bad request\"}");
        return;
    };
    if request_line.starts_with("GET /health ") {
        write_response(stream, "200 OK", "{\"status\":\"ok\",\"engine\":\"rust-historian\"}");
        return;
    }
    if request_line.starts_with("POST /reduce ") {
        match handle_reduce(&body) {
            Ok(value) => write_response(stream, "200 OK", &value.to_string()),
            Err(err) => write_response(stream, "500 Internal Server Error", &json!({"error": err}).to_string()),
        }
        return;
    }
    write_response(stream, "404 Not Found", "{\"error\":\"not found\"}");
}

fn main() {
    let port = env::var("HISTORIAN_PORT").unwrap_or_else(|_| "18011".to_string());
    let listener = TcpListener::bind(format!("127.0.0.1:{port}")).expect("historian bind");
    eprintln!("Rust historian listening on 127.0.0.1:{port}");
    for stream in listener.incoming().flatten() {
        let mut stream = stream;
        serve(&mut stream);
    }
}
