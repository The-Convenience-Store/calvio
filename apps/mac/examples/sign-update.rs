//! Signs an update for `release.sh`, and makes the key for it, once.
//!   sign-update new-key <key file>                    asks for a password, prints the public key
//!   sign-update <key file> <zip> <version> <address>  writes latest.json beside the zip, for Apple silicon
//! The password is asked for, or read from `APP_UPDATE_KEY_PASSWORD`. Whoever loses the key can't update the apps out there.

use minisign::{KeyPair, PublicKey, SecretKey};
use serde_json::json;
use std::{error::Error, fs, io::Cursor, os::unix::fs::OpenOptionsExt, path::Path};

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let password = std::env::var("APP_UPDATE_KEY_PASSWORD").ok();
    match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        ["new-key", file] => {
            // Never over an old key, and only for this user.
            let key = fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(file)?;
            let pair = KeyPair::generate_and_write_encrypted_keypair(std::io::sink(), key, None, password)?;
            println!("{}", pair.pk.to_base64());
        }
        [file, zip, version, address] => {
            // shortcut: one kind of Mac. Put both in one latest.json when there's an Intel build too.
            let platform = "darwin-aarch64";
            let (key, bytes) = (SecretKey::from_file(file, password)?, fs::read(zip)?);
            let signature = minisign::sign(None, &key, Cursor::new(&bytes), Some(&format!("{platform} {version}")), None)?;
            // The apps out there check with this one, so another key would stop every update.
            let public = PublicKey::from_base64(&std::env::var("APP_UPDATE_KEY")?)?;
            minisign::verify(&public, &signature, Cursor::new(&bytes), true, false, false)?;
            let feed = json!({ "version": version, "platforms": { platform: { "url": address, "signature": signature.to_string() } } });
            fs::write(Path::new(zip).with_file_name("latest.json"), feed.to_string())?;
        }
        _ => return Err("sign-update new-key <key file>, or sign-update <key file> <zip> <version> <address>".into()),
    }
    Ok(())
}
