//! The calculations by name.

use serde_json::Value;

pub fn call(name: &str, input: Value) -> Result<Value, String> {
    match name {
        "echo" => Ok(input),
        _ => Err(format!("no calculation named {name}")),
    }
}
