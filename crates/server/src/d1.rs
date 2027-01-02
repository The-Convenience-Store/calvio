//! The little of D1 we need. Not the `worker` crate: on a panic it ends the whole isolate, with every other request in it.

use serde::de::DeserializeOwned;
use wasm_bindgen::prelude::*;

use crate::parse;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(typescript_type = "D1Database")]
    pub type D1Database;
    #[wasm_bindgen(method, catch)]
    fn prepare(this: &D1Database, sql: &str) -> Result<Statement, JsValue>;

    type Statement;
    #[wasm_bindgen(method, catch, variadic)]
    fn bind(this: &Statement, values: &[JsValue]) -> Result<Statement, JsValue>;
    #[wasm_bindgen(method, catch)]
    async fn all(this: &Statement) -> Result<Found, JsValue>;

    type Found;
    #[wasm_bindgen(method, getter)]
    fn results(this: &Found) -> JsValue;
}

pub async fn rows<T: DeserializeOwned>(db: &D1Database, sql: &str, bind: &[JsValue]) -> Result<Vec<T>, JsValue> {
    let found = db.prepare(sql)?.bind(bind)?.all().await?;
    // As one text, so the rows cross from JavaScript once and not field by field.
    parse(&String::from(js_sys::JSON::stringify(&found.results())?))
}

pub fn num(v: i64) -> JsValue {
    JsValue::from_f64(v as f64)
}
