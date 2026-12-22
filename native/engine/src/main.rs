//! The calculation process of the DrillBit Twin server. The server starts it and talks to it over standard input and
//! output; it ends when that connection closes. A failed calculation answers with an error and affects nothing else.
//!
//! Frames, both ways: length (u32, little endian, counts what follows), request number (u32), kind (u8), content.

mod analysis;
mod calls;
mod config;
mod drillstring;
mod hydraulics;
mod py;
mod records;
mod samples;
mod states;
mod wellbore;

use drillbit_history::{Aggregator, Mode};
use serde_json::Value;
use std::collections::HashMap;
use std::io::{self, Read, Write};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender};
use std::sync::{Arc, Mutex};
use std::thread;

const CALL: u8 = 1; // name, newline, JSON -> JSON
const HISTORY: u8 = 2; // settings as JSON; then DATA frames and one END -> lines of buckets
const DATA: u8 = 3;
const END: u8 = 4;
const ABANDON: u8 = 5;
const MAX_FRAME: usize = 1 << 30;

type Out = Arc<Mutex<io::Stdout>>;

enum Piece {
    Data(Vec<u8>),
    End,
}

fn answer(out: &Out, id: u32, result: Result<Vec<u8>, String>) {
    let (kind, body) = match result {
        Ok(body) => (0u8, body),
        Err(message) => (1u8, message.into_bytes()),
    };
    let mut frame = Vec::with_capacity(body.len() + 9);
    frame.extend(((body.len() + 5) as u32).to_le_bytes());
    frame.extend(id.to_le_bytes());
    frame.push(kind);
    frame.extend(body);
    let mut out = out.lock().unwrap_or_else(|e| e.into_inner());
    if out.write_all(&frame).and_then(|_| out.flush()).is_err() {
        std::process::exit(0); // the server is gone
    }
}

fn guarded(work: impl FnOnce() -> Result<Vec<u8>, String>) -> Result<Vec<u8>, String> {
    catch_unwind(AssertUnwindSafe(work)).unwrap_or_else(|cause| {
        let text = cause.downcast_ref::<String>().cloned().or_else(|| cause.downcast_ref::<&str>().map(|s| s.to_string()));
        Err(format!("calculation stopped: {}", text.unwrap_or_default()))
    })
}

fn names(v: &Value) -> Vec<Vec<u8>> {
    v.as_array().map(|a| a.iter().filter_map(|n| n.as_str()).map(|n| n.as_bytes().to_vec()).collect()).unwrap_or_default()
}

fn history(settings: &[u8], pieces: Receiver<Piece>) -> Option<Result<Vec<u8>, String>> {
    let mut run = || -> Option<Result<Vec<u8>, String>> {
        let fail = |e| Some(Err(format!("history: {e:?}")));
        let v: Value = match serde_json::from_slice(settings) {
            Ok(v) => v,
            Err(e) => return Some(Err(e.to_string())),
        };
        let mode = match v["mode"].as_str() {
            Some("envelope") => Mode::Envelope,
            Some("counted") => Mode::Counted,
            _ => Mode::Average,
        };
        let only = names(&v["only"]);
        let mut work = Aggregator::new(mode, v["bucket"].as_i64().unwrap_or(0).max(1), if only.is_empty() { None } else { Some(only) }, names(&v["discrete"]));
        loop {
            match pieces.recv() {
                Ok(Piece::Data(chunk)) => {
                    if let Err(e) = work.feed(&chunk) {
                        return fail(e);
                    }
                }
                Ok(Piece::End) => return Some(work.finish().map(String::into_bytes).map_err(|e| format!("history: {e:?}"))),
                Err(_) => return None, // abandoned
            }
        }
    };
    catch_unwind(AssertUnwindSafe(&mut run)).unwrap_or_else(|_| Some(Err("history: stopped".into())))
}

fn main() {
    let out: Out = Arc::new(Mutex::new(io::stdout()));
    let mut input = io::stdin().lock();
    let mut open: HashMap<u32, SyncSender<Piece>> = HashMap::new();
    loop {
        let mut head = [0u8; 9];
        if input.read_exact(&mut head).is_err() {
            return;
        }
        let size = u32::from_le_bytes([head[0], head[1], head[2], head[3]]) as usize;
        let id = u32::from_le_bytes([head[4], head[5], head[6], head[7]]);
        if !(5..=MAX_FRAME).contains(&size) {
            eprintln!("drillbit_engine: a frame of {size} bytes; stopping");
            std::process::exit(2);
        }
        let mut body = vec![0u8; size - 5];
        if input.read_exact(&mut body).is_err() {
            return;
        }
        match head[8] {
            CALL => {
                let out = out.clone();
                thread::spawn(move || {
                    let result = guarded(|| {
                        let cut = body.iter().position(|&b| b == b'\n').ok_or("no function name")?;
                        let name = std::str::from_utf8(&body[..cut]).map_err(|e| e.to_string())?;
                        let input: Value = serde_json::from_slice(&body[cut + 1..]).map_err(|e| e.to_string())?;
                        calls::call(name, input).and_then(|v| serde_json::to_vec(&v).map_err(|e| e.to_string()))
                    });
                    answer(&out, id, result);
                });
            }
            HISTORY => {
                let (send, pieces) = sync_channel(16);
                open.insert(id, send);
                let out = out.clone();
                thread::spawn(move || {
                    if let Some(result) = history(&body, pieces) {
                        answer(&out, id, result);
                    }
                });
            }
            // A failed run has dropped its receiver; what still arrives for it is ignored.
            DATA => {
                if let Some(send) = open.get(&id) {
                    let _ = send.send(Piece::Data(body));
                }
            }
            END => {
                if let Some(send) = open.remove(&id) {
                    let _ = send.send(Piece::End);
                }
            }
            ABANDON => {
                open.remove(&id);
            }
            _ => answer(&out, id, Err("unknown request".into())),
        }
    }
}
