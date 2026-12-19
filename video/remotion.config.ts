import { Config } from "@remotion/cli/config";
import { existsSync } from "node:fs";
import { homedir } from "node:os";

const local =
	homedir() +
	"/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell";
const browser =
	process.env.REMOTION_BROWSER_EXECUTABLE || (existsSync(local) ? local : null);
if (browser) Config.setBrowserExecutable(browser);
Config.setOverwriteOutput(true);
Config.setConcurrency(5);
Config.setCrf(16);
Config.setVideoImageFormat("jpeg");
Config.setJpegQuality(96);
