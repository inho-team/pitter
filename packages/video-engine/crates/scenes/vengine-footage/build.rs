use std::path::PathBuf;
use std::process::Command;

fn query(tool: &str, args: &[&str]) -> Option<PathBuf> {
    let out = Command::new(tool).args(args).output().ok()?;
    let value = std::str::from_utf8(&out.stdout).ok()?.trim();
    (out.status.success() && !value.is_empty()).then(|| PathBuf::from(value))
}

fn ffmpeg_dirs() -> (PathBuf, PathBuf) {
    if let Some(prefix) = std::env::var_os("FFMPEG_DIR").map(PathBuf::from) {
        return (prefix.join("include"), prefix.join("lib"));
    }
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let prefix = query("brew", &["--prefix", "ffmpeg"])
            .unwrap_or_else(|| PathBuf::from("/opt/homebrew/opt/ffmpeg"));
        return (prefix.join("include"), prefix.join("lib"));
    }
    if std::env::var_os("HOST") == std::env::var_os("TARGET") {
        if let (Some(include), Some(lib)) = (
            query("pkg-config", &["--variable=includedir", "libavformat"]),
            query("pkg-config", &["--variable=libdir", "libavformat"]),
        ) {
            return (include, lib);
        }
    }
    panic!(
        "Set FFMPEG_DIR to the FFmpeg SDK containing include and lib, or configure pkg-config for a native build"
    )
}

fn main() {
    println!("cargo:rerun-if-changed=src/lib.rs");
    println!("cargo:rerun-if-changed=cpp/decoder.h");
    println!("cargo:rerun-if-changed=cpp/decoder.cpp");
    println!("cargo:rerun-if-env-changed=FFMPEG_DIR");

    println!("cargo:rerun-if-env-changed=PKG_CONFIG_PATH");
    println!("cargo:rerun-if-env-changed=PKG_CONFIG_LIBDIR");
    let (include, lib_dir) = ffmpeg_dirs();
    if !include.join("libavformat/avformat.h").is_file() {
        panic!(
            "FFmpeg headers not found: {} (set FFMPEG_DIR to the FFmpeg SDK root)",
            include.display()
        );
    }

    cxx_build::bridge("src/lib.rs")
        .file("cpp/decoder.cpp")
        .std("c++17")
        .include(&include)
        .flag_if_supported("-Wall")
        .flag_if_supported("-Wextra")
        .compile("vengine-footage-cpp");

    println!("cargo:rustc-link-search=native={}", lib_dir.display());
    for lib in ["avformat", "avcodec", "avutil", "swscale"] {
        println!("cargo:rustc-link-lib=dylib={lib}");
    }
}
