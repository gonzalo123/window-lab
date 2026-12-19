use std::{env, path::PathBuf, process::Command};
fn main() {
    println!("cargo:rerun-if-changed=src/platform");
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let mut build = match env::var("CARGO_CFG_TARGET_OS").unwrap().as_str() {
        "macos" => {
            let mut cmd = Command::new("swiftc");
            cmd.args(["-target", "arm64-apple-macosx15.0", "-module-cache-path"])
                .arg(out.join("modules"))
                .args([
                    "-O",
                    "-parse-as-library",
                    "src/platform/mac.swift",
                    "src/platform/accessibility.swift",
                    "-o",
                ])
                .arg(out.join("window"));
            cmd
        }
        "windows" => {
            let mut cmd = Command::new("cl.exe");
            cmd.arg(format!("/Fo{}", out.join("window.obj").display()));
            cmd.args([
                "/nologo",
                "/std:c++20",
                "/EHsc",
                "/O2",
                "/utf-8",
                "src/platform/windows.cpp",
                "/link",
                "user32.lib",
                "dwmapi.lib",
                "windowsapp.lib",
                "d3d11.lib",
            ])
            .arg(format!("/OUT:{}", out.join("window.exe").display()));
            cmd
        }
        _ => return,
    };
    assert!(build.status().expect("Native toolchain required").success());
}
