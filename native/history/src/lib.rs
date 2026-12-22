//! Buckets recorded rig telemetry for the charts.
//!
//! Input is PostgreSQL's binary COPY stream of `SELECT time, fields FROM telemetry.<table>`. Output is, per bucket and field,
//! either the average (last value for on/off and code fields) or the lowest / highest / last sample with its time.
//! The rules are those of the SQL in `backend/services/timescale.py`, which remains as the fallback, and
//! `backend/tests/test_native_history.py` holds the two to the same answers. Nothing is interpolated or filled in.
//!
//! The library is deliberately unforgiving: anything it does not fully understand is an error, never a guess, and the
//! caller then runs the SQL instead.

mod copy;
mod json;

use std::collections::HashMap;

pub use copy::Copy;

const MICROS: i64 = 1_000_000;
/// PostgreSQL counts microseconds from 2000-01-01; charts count seconds from 1970-01-01.
const PG_EPOCH_S: i64 = 946_684_800;

#[derive(Debug, PartialEq)]
pub enum Error {
    /// The stream is not what PostgreSQL promises to send.
    Stream(&'static str),
    /// A stored document is not a flat JSON object.
    Json(&'static str),
    /// A number does not fit a 64-bit float; PostgreSQL refuses it too.
    Range,
}

#[derive(Clone, Copy, PartialEq)]
pub enum Mode {
    Average,
    Envelope,
    /// The average (or the last number of a code field) with how many numbers are behind it. A line with an empty name
    /// counts the bucket's samples.
    Counted,
}

#[derive(Clone, Copy)]
struct Cell {
    n: u64,
    sum: f64,
    min: f64,
    t_min: i64,
    max: f64,
    t_max: i64,
    /// Newest sample, and whether it was a number. A code field whose newest sample is not a number has no value.
    last: Option<f64>,
    t_last: i64,
}

impl Cell {
    const EMPTY: Cell = Cell { n: 0, sum: 0.0, min: 0.0, t_min: 0, max: 0.0, t_max: 0, last: None, t_last: i64::MIN };

    fn add(&mut self, t: i64, value: Option<f64>, numbers_only: bool) {
        if t >= self.t_last && !(numbers_only && value.is_none()) {
            self.t_last = t;
            self.last = value;
        }
        let Some(v) = value else { return };
        if self.n == 0 || v < self.min || (v == self.min && t < self.t_min) {
            self.min = v;
            self.t_min = t;
        }
        if self.n == 0 || v > self.max || (v == self.max && t < self.t_max) {
            self.max = v;
            self.t_max = t;
        }
        self.n += 1;
        self.sum += v;
    }
}

struct Field {
    name: Vec<u8>,
    wanted: bool,
    discrete: bool,
}

pub struct Aggregator {
    mode: Mode,
    bucket_us: i64,
    only: Option<Vec<Vec<u8>>>,
    discrete: Vec<Vec<u8>>,
    copy: Copy,
    fields: Vec<Field>,
    index: HashMap<Vec<u8>, usize>,
    /// Field numbers in the order of the previous sample. Consecutive samples nearly always list the same fields.
    order: Vec<usize>,
    buckets: HashMap<i64, Vec<Cell>>,
    /// Bucket being filled, kept out of the map while samples keep falling into it.
    current: Option<(i64, Vec<Cell>)>,
}

impl Aggregator {
    pub fn new(mode: Mode, bucket_s: i64, only: Option<Vec<Vec<u8>>>, discrete: Vec<Vec<u8>>) -> Self {
        let total = Field { name: Vec::new(), wanted: true, discrete: false };
        Aggregator {
            mode,
            bucket_us: bucket_s.max(1) * MICROS,
            only,
            discrete,
            copy: Copy::default(),
            fields: if mode == Mode::Counted { vec![total] } else { Vec::new() },
            index: HashMap::new(),
            order: Vec::new(),
            buckets: HashMap::new(),
            current: None,
        }
    }

    pub fn feed(&mut self, chunk: &[u8]) -> Result<(), Error> {
        let mut copy = std::mem::take(&mut self.copy);
        let result = copy.feed(chunk, |t, document| self.sample(t, document));
        self.copy = copy;
        result
    }

    fn field(&mut self, position: usize, name: &[u8]) -> usize {
        if let Some(&i) = self.order.get(position) {
            if self.fields[i].name == name {
                return i;
            }
        }
        let i = match self.index.get(name) {
            Some(&i) => i,
            None => {
                let i = self.fields.len();
                self.fields.push(Field {
                    name: name.to_vec(),
                    wanted: self.only.as_ref().is_none_or(|list| list.iter().any(|f| f == name)),
                    discrete: self.discrete.iter().any(|f| f == name),
                });
                self.index.insert(name.to_vec(), i);
                i
            }
        };
        if position < self.order.len() {
            self.order[position] = i;
        } else if position == self.order.len() {
            self.order.push(i);
        }
        i
    }

    fn sample(&mut self, pg_us: i64, document: &[u8]) -> Result<(), Error> {
        let t = pg_us + PG_EPOCH_S * MICROS;
        let bucket = t.div_euclid(self.bucket_us) * (self.bucket_us / MICROS);
        let mut cells = match self.current.take() {
            Some((b, cells)) if b == bucket => cells,
            previous => {
                if let Some((b, cells)) = previous {
                    self.buckets.insert(b, cells);
                }
                self.buckets.remove(&bucket).unwrap_or_default()
            }
        };
        let numbers_only = self.mode != Mode::Average;
        if self.mode == Mode::Counted {
            if cells.is_empty() {
                cells.push(Cell::EMPTY);
            }
            cells[0].add(t, Some(0.0), true);
        }
        let result = json::each(document, |position, name, value| {
            let i = self.field(position, name);
            if self.fields[i].wanted {
                if cells.len() <= i {
                    cells.resize(i + 1, Cell::EMPTY);
                }
                cells[i].add(t, value, numbers_only);
            }
        });
        self.current = Some((bucket, cells));
        result
    }

    /// Tab-separated lines ordered by bucket: `bucket name value` or `bucket name min t_min max t_max last n`.
    /// Field names are JSON strings, so a name containing a tab or a line break cannot break the format.
    pub fn finish(mut self) -> Result<String, Error> {
        self.copy.finish()?;
        if let Some((b, cells)) = self.current.take() {
            self.buckets.insert(b, cells);
        }
        let names: Vec<String> = self.fields.iter().map(|f| json::quote(&f.name)).collect::<Result<_, _>>()?;
        let mut keys: Vec<i64> = self.buckets.keys().copied().collect();
        keys.sort_unstable();
        let mut out = String::new();
        let secs = |us: i64| us as f64 / MICROS as f64;
        use std::fmt::Write;
        for b in keys {
            for (i, c) in self.buckets[&b].iter().enumerate() {
                let written = match self.mode {
                    Mode::Average => {
                        let value = if self.fields[i].discrete { c.last } else if c.n > 0 { Some(c.sum / c.n as f64) } else { None };
                        let Some(v) = value else { continue };
                        if !v.is_finite() {
                            return Err(Error::Range);
                        }
                        writeln!(out, "{b}\t{}\t{v:?}", names[i])
                    }
                    Mode::Counted => {
                        let (true, Some(last)) = (c.n > 0, c.last) else { continue };
                        let v = if self.fields[i].discrete { last } else { c.sum / c.n as f64 };
                        if !v.is_finite() {
                            return Err(Error::Range);
                        }
                        writeln!(out, "{b}\t{}\t{v:?}\t{}", names[i], c.n)
                    }
                    Mode::Envelope => {
                        let (true, Some(last)) = (c.n > 0, c.last) else { continue };
                        writeln!(out, "{b}\t{}\t{:?}\t{:?}\t{:?}\t{:?}\t{last:?}\t{}", names[i], c.min, secs(c.t_min), c.max, secs(c.t_max), c.n)
                    }
                };
                written.expect("writing to a string cannot fail");
            }
        }
        Ok(out)
    }
}

// ---------------------------------------------------------------- C interface used by Python's ctypes

pub struct Handle {
    engine: Option<Aggregator>,
    output: Vec<u8>,
}

fn lines(bytes: &[u8]) -> Vec<Vec<u8>> {
    bytes.split(|b| *b == b'\n').filter(|s| !s.is_empty()).map(|s| s.to_vec()).collect()
}

fn code(error: Error) -> i32 {
    match error {
        Error::Stream(_) => -1,
        Error::Json(_) => -2,
        Error::Range => -3,
    }
}

/// Runs `f`, turning a bug in this library into an error code instead of taking the backend down with it.
fn guarded(f: impl FnOnce() -> i64) -> i64 {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)).unwrap_or(-9)
}

/// # Safety
/// `ptr` must be null or point to `len` readable bytes.
unsafe fn bytes<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
    if ptr.is_null() || len == 0 { &[] } else { std::slice::from_raw_parts(ptr, len) }
}

/// Version of this interface. Python refuses a library that does not answer with the number it was written for.
#[no_mangle]
pub extern "C" fn dbh_abi() -> i32 {
    2
}

/// # Safety
/// `mode` is 0 for averages, 1 for the envelope, 2 for averages with counts.
/// `only` and `discrete` are newline-separated field names of the given lengths (`only` null = every field).
#[no_mangle]
pub unsafe extern "C" fn dbh_new(mode: i32, bucket_s: i64, only: *const u8, only_len: usize, discrete: *const u8, discrete_len: usize) -> *mut Handle {
    let only = if only.is_null() { None } else { Some(lines(bytes(only, only_len))) };
    let mode = match mode {
        0 => Mode::Average,
        1 => Mode::Envelope,
        _ => Mode::Counted,
    };
    let engine = Aggregator::new(mode, bucket_s, only, lines(bytes(discrete, discrete_len)));
    Box::into_raw(Box::new(Handle { engine: Some(engine), output: Vec::new() }))
}

/// # Safety
/// `handle` comes from `dbh_new` and is not used by another thread at the same time.
#[no_mangle]
pub unsafe extern "C" fn dbh_feed(handle: *mut Handle, data: *const u8, len: usize) -> i32 {
    guarded(|| {
        let Some(engine) = (unsafe { (*handle).engine.as_mut() }) else { return -4 };
        engine.feed(unsafe { bytes(data, len) }).map_or_else(|e| code(e) as i64, |_| 0)
    }) as i32
}

/// Returns the number of result bytes, or a negative error. The bytes stay valid until `dbh_free`.
///
/// # Safety
/// `handle` comes from `dbh_new`; `out` points to writable memory for one pointer.
#[no_mangle]
pub unsafe extern "C" fn dbh_finish(handle: *mut Handle, out: *mut *const u8) -> i64 {
    guarded(|| {
        let handle = unsafe { &mut *handle };
        let Some(engine) = handle.engine.take() else { return -4 };
        match engine.finish() {
            Ok(text) => {
                handle.output = text.into_bytes();
                unsafe { *out = handle.output.as_ptr() };
                handle.output.len() as i64
            }
            Err(e) => code(e) as i64,
        }
    })
}

/// # Safety
/// `handle` comes from `dbh_new` and is not used afterwards.
#[no_mangle]
pub unsafe extern "C" fn dbh_free(handle: *mut Handle) {
    if !handle.is_null() {
        drop(Box::from_raw(handle));
    }
}
