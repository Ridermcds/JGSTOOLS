use std::path::Path;

fn main() {
    println!("cargo::rustc-check-cfg=cfg(has_local_secrets)");
    println!("cargo::rerun-if-changed=src/secrets.local.rs");
    println!("cargo::rerun-if-changed=src/secrets.example.rs");

    if Path::new("src/secrets.local.rs").exists() {
        println!("cargo::rustc-cfg=has_local_secrets");
    }

    tauri_build::build();
}
