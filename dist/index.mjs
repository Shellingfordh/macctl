#!/usr/bin/env node
import { Command } from "commander";
import chalk from "chalk";
import { arch, cpus, freemem, homedir, loadavg, platform, release, totalmem, uptime } from "os";
import { execFile, execFileSync, spawn, spawnSync } from "child_process";
import ora from "ora";
import { chmodSync, constants, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "fs";
import { access, appendFile, lstat, mkdir, readFile, readdir, rm, stat, writeFile } from "fs/promises";
import { dirname, extname, join, resolve } from "path";
import { promisify } from "util";
import { fileURLToPath } from "url";
import checkbox from "@inquirer/checkbox";
import confirm from "@inquirer/confirm";
import { createHash } from "crypto";
// \0rolldown/runtime.js
var __defProp = Object.defineProperty;
var __exportAll = (all, no_symbols) => {
	let target = {};
	for (var name in all) __defProp(target, name, {
		get: all[name],
		enumerable: true
	});
	if (!no_symbols) __defProp(target, Symbol.toStringTag, { value: "Module" });
	return target;
};
// src/platform.ts
function safe(cmd, args) {
	try {
		return execFileSync(cmd, args, {
			encoding: "utf8",
			timeout: 5e3
		}).trim();
	} catch {
		return "";
	}
}
function detectChip() {
	const brand = safe("/usr/sbin/sysctl", ["-n", "machdep.cpu.brand_string"]);
	const a = arch();
	if (a === "arm64" || /Apple/i.test(brand)) return {
		family: "apple-silicon",
		name: brand || "Apple Silicon"
	};
	if (a === "x64" || /Intel/i.test(brand)) return {
		family: "intel",
		name: brand || "Intel"
	};
	return {
		family: "unknown",
		name: brand || a
	};
}
function getPlatformInfo() {
	const chip = detectChip();
	const product = safe("/usr/bin/sw_vers", ["-productVersion"]);
	const build = safe("/usr/bin/sw_vers", ["-buildVersion"]);
	return {
		os: platform(),
		version: product || release(),
		build,
		arch: arch(),
		chip: chip.family,
		chipName: chip.name,
		cores: cpus().length,
		memoryTotalGb: Math.round(totalmem() / 1024 ** 3 * 10) / 10,
		memoryFreeGb: Math.round(freemem() / 1024 ** 3 * 10) / 10,
		home: homedir(),
		node: process.version,
		supported: platform() === "darwin" && (arch() === "arm64" || arch() === "x64")
	};
}
/** Paths and commands that differ by arch — keep logic branching here only. */
function archNotes(info = getPlatformInfo()) {
	const notes = [];
	if (info.chip === "apple-silicon") {
		notes.push("Apple Silicon: Homebrew 默认前缀 /opt/homebrew");
		notes.push("Rosetta 路径 /usr/local 也可能存在（Intel 转译软件）");
	} else if (info.chip === "intel") notes.push("Intel: Homebrew 默认前缀 /usr/local");
	notes.push("清理规则本身与芯片无关；Docker / Xcode / 浏览器路径在两边通用");
	return notes;
}
// src/types.ts
/** Canonical category registry (display strings come from i18n). */
const CATEGORIES = {
	trash: {
		id: "trash",
		group: "System junk",
		risk: "safe"
	},
	temp: {
		id: "temp",
		group: "System junk",
		risk: "safe"
	},
	"user-cache": {
		id: "user-cache",
		group: "System junk",
		risk: "moderate"
	},
	"user-logs": {
		id: "user-logs",
		group: "System junk",
		risk: "moderate"
	},
	browser: {
		id: "browser",
		group: "Browser",
		risk: "safe"
	},
	dev: {
		id: "dev",
		group: "Development",
		risk: "moderate"
	},
	apps: {
		id: "apps",
		group: "Apps",
		risk: "moderate"
	},
	finder: {
		id: "finder",
		group: "System junk",
		risk: "safe"
	},
	installer: {
		id: "installer",
		group: "Storage",
		risk: "risky"
	},
	leftovers: {
		id: "leftovers",
		group: "Apps",
		risk: "risky"
	},
	homebrew: {
		id: "homebrew",
		group: "Development",
		risk: "moderate"
	},
	docker: {
		id: "docker",
		group: "Development",
		risk: "risky"
	},
	"large-files": {
		id: "large-files",
		group: "Storage",
		risk: "risky"
	},
	"ios-backups": {
		id: "ios-backups",
		group: "Backups",
		risk: "risky"
	},
	"mail-attachments": {
		id: "mail-attachments",
		group: "Storage",
		risk: "risky"
	},
	"document-versions": {
		id: "document-versions",
		group: "Storage",
		risk: "risky"
	},
	duplicates: {
		id: "duplicates",
		group: "Storage",
		risk: "risky"
	},
	"launch-orphans": {
		id: "launch-orphans",
		group: "Maintenance",
		risk: "moderate"
	},
	"app-support-orphans": {
		id: "app-support-orphans",
		group: "Apps",
		risk: "moderate"
	},
	"container-orphans": {
		id: "container-orphans",
		group: "Apps",
		risk: "moderate"
	},
	"group-container-orphans": {
		id: "group-container-orphans",
		group: "Apps",
		risk: "moderate"
	},
	"root-orphans": {
		id: "root-orphans",
		group: "Apps",
		risk: "moderate"
	},
	"home-cache": {
		id: "home-cache",
		group: "System junk",
		risk: "moderate"
	},
	"mail-backups": {
		id: "mail-backups",
		group: "Storage",
		risk: "moderate"
	},
	rebuildable: {
		id: "rebuildable",
		group: "System junk",
		risk: "moderate"
	},
	"ml-models": {
		id: "ml-models",
		group: "Apps",
		risk: "risky"
	},
	purgeable: {
		id: "purgeable",
		group: "System junk",
		risk: "safe"
	}
};
// src/lib/fs.ts
const execFileAsync$1 = promisify(execFile);
const HOME$1 = homedir();
const PROTECTED = [
	"/System",
	"/usr",
	"/bin",
	"/sbin",
	"/etc",
	"/var",
	"/private/var/db",
	"/Library/Apple",
	"/Applications/Utilities"
];
async function exists(path) {
	try {
		await access(path, constants.F_OK);
		return true;
	} catch {
		return false;
	}
}
function isProjectPath(path) {
	const r = resolve(path);
	if ([
		join(HOME$1, "Projects"),
		join(HOME$1, "projects"),
		join(HOME$1, "Developer")
	].some((root) => r === root || r.startsWith(root + "/"))) return true;
	let dir = r;
	try {
		if (!statSync(dir).isDirectory()) dir = resolve(dir, "..");
	} catch {
		dir = resolve(dir, "..");
	}
	const markers = [
		".git",
		"package.json",
		"Cargo.toml",
		"go.mod",
		"pyproject.toml",
		"Package.swift"
	];
	while (dir.startsWith(HOME$1 + "/") && dir !== HOME$1 && dir !== "/") {
		if (markers.some((m) => existsSync(join(dir, m)))) return true;
		const parent = resolve(dir, "..");
		if (parent === dir) break;
		dir = parent;
	}
	return false;
}
function isProtected$1(path) {
	const r = resolve(path);
	if (r === "/" || r === HOME$1) return true;
	if (isProjectPath(r)) return true;
	return PROTECTED.some((p) => r === p || r.startsWith(p + "/"));
}
/** Fast directory size via `du -sk` (APFS-friendly); file uses lstat. */
async function getSize(path) {
	try {
		const s = await lstat(path);
		if (s.isSymbolicLink()) return 0;
		if (s.isFile()) return s.size;
		if (!s.isDirectory()) return 0;
		try {
			const { stdout } = await execFileAsync$1("/usr/bin/du", ["-sk", path], {
				timeout: 6e3,
				maxBuffer: 262144
			});
			const kb = parseInt(String(stdout).trim().split(/\s+/)[0] ?? "", 10);
			return Number.isFinite(kb) ? kb * 1024 : 0;
		} catch {
			return getDirectorySize(path, 0, 2);
		}
	} catch {
		return 0;
	}
}
async function getDirectorySize(dir, depth, maxDepth) {
	if (depth > maxDepth) return 0;
	let total = 0;
	let entries;
	try {
		entries = await readdir(dir, { withFileTypes: true });
	} catch {
		return 0;
	}
	const tasks = [];
	for (const e of entries) {
		const full = join(dir, e.name);
		if (e.isSymbolicLink()) continue;
		if (e.isFile()) tasks.push(stat(full).then((s) => s.size).catch(() => 0));
		else if (e.isDirectory()) tasks.push(getDirectorySize(full, depth + 1, maxDepth));
	}
	const parts = await Promise.all(tasks);
	for (const n of parts) total += n;
	return total;
}
/** Well-known dirs that must stay; only wipe their contents. */
function shouldEmptyOnly(path) {
	const r = resolve(path);
	return (/* @__PURE__ */ new Set([
		resolve(join(HOME$1, "Library", "Logs")),
		resolve(join(HOME$1, "Library", "Caches")),
		resolve(join(HOME$1, ".Trash")),
		"/tmp",
		"/private/tmp"
	])).has(r);
}
/** Delete children inside dir; leave the directory itself. */
async function emptyDirectory(dir) {
	let entries;
	try {
		entries = await readdir(dir);
	} catch (e) {
		return e instanceof Error ? e.message : String(e);
	}
	let removed = 0;
	let lastErr = null;
	for (const name of entries) {
		const full = join(dir, name);
		try {
			await rm(full, {
				recursive: true,
				force: true
			});
			removed += 1;
		} catch (e) {
			lastErr = e instanceof Error ? e.message : String(e);
		}
	}
	if (removed > 0 || entries.length === 0) return null;
	return lastErr ?? "EMPTY_FAILED";
}
async function removePath(path, opts) {
	if (isProtected$1(path)) return "PROTECTED_PATH";
	if (opts?.emptyOnly || shouldEmptyOnly(path)) try {
		const s = await lstat(path);
		if (s.isDirectory() && !s.isSymbolicLink()) return emptyDirectory(path);
	} catch (e) {
		return e instanceof Error ? e.message : String(e);
	}
	try {
		await rm(path, {
			recursive: true,
			force: true
		});
		return null;
	} catch (e) {
		const msg = e instanceof Error ? e.message : String(e);
		if (/EACCES|EPERM|ENOTEMPTY|EBUSY/i.test(msg)) try {
			if ((await lstat(path)).isDirectory()) return emptyDirectory(path);
		} catch {}
		return msg;
	}
}
/** Run async tasks with a concurrency cap. */
async function mapPool(items, concurrency, fn) {
	const results = new Array(items.length);
	let next = 0;
	const workers = Array.from({ length: Math.min(concurrency, Math.max(items.length, 1)) }, async () => {
		while (next < items.length) {
			const i = next++;
			results[i] = await fn(items[i], i);
		}
	});
	await Promise.all(workers);
	return results;
}
// src/lib/collect.ts
async function named(entries) {
	return (await mapPool(entries, 8, async (e) => {
		if (!await exists(e.path)) return null;
		try {
			const [size, s] = await Promise.all([getSize(e.path), stat(e.path)]);
			if (size <= 0) return null;
			return {
				path: e.path,
				size,
				name: e.name,
				isDirectory: s.isDirectory(),
				risk: e.risk,
				category: e.category,
				rebuildable: e.rebuildable,
				emptyOnly: e.emptyOnly,
				note: e.note,
				modifiedAt: s.mtime
			};
		} catch {
			return null;
		}
	})).filter((x) => x !== null);
}
// src/lib/paths.ts
const HOME = homedir();
/** Resolve Homebrew prefixes on both Apple Silicon and Intel. */
function homebrewPrefixes() {
	return ["/opt/homebrew", "/usr/local"].filter((p) => existsSync(join(p, "bin", "brew")) || existsSync(p));
}
const P = {
	caches: join(HOME, "Library", "Caches"),
	logs: join(HOME, "Library", "Logs"),
	trash: join(HOME, ".Trash"),
	downloads: join(HOME, "Downloads"),
	desktop: join(HOME, "Desktop"),
	documents: join(HOME, "Documents"),
	tmp: "/tmp",
	applications: "/Applications",
	userApplications: join(HOME, "Applications"),
	preferences: join(HOME, "Library", "Preferences"),
	appSupport: join(HOME, "Library", "Application Support"),
	containers: join(HOME, "Library", "Containers"),
	groupContainers: join(HOME, "Library", "Group Containers"),
	homeCache: join(HOME, ".cache"),
	library: join(HOME, "Library"),
	ollamaModels: join(HOME, ".ollama", "models"),
	mediaAnalysis: join(HOME, "Library", "Containers", "com.apple.mediaanalysisd"),
	ampArtwork: join(HOME, "Library", "Containers", "com.apple.AMPArtworkAgent"),
	launchAgents: join(HOME, "Library", "LaunchAgents"),
	savedState: join(HOME, "Library", "Saved Application State"),
	iosBackups: join(HOME, "Library", "Application Support", "MobileSync", "Backup"),
	mailDownloads: join(HOME, "Library", "Containers", "com.apple.mail", "Data", "Library", "Mail Downloads"),
	mailDownloadsLegacy: join(HOME, "Library", "Mail Downloads"),
	documentRevisions: join(HOME, "Library", "DocumentRevisions"),
	documentRevisionsVolume: "/.DocumentRevisions-V100",
	chrome: join(HOME, "Library", "Caches", "Google", "Chrome"),
	safari: join(HOME, "Library", "Caches", "com.apple.Safari"),
	firefox: join(HOME, "Library", "Caches", "Firefox", "Profiles"),
	arc: join(HOME, "Library", "Caches", "company.thebrowser.Browser"),
	edge: join(HOME, "Library", "Caches", "com.microsoft.edgemac"),
	edgeAlt: join(HOME, "Library", "Caches", "Microsoft Edge"),
	brave: join(HOME, "Library", "Caches", "BraveSoftware", "Brave-Browser"),
	chromium: join(HOME, "Library", "Caches", "Chromium"),
	opera: join(HOME, "Library", "Caches", "com.operasoftware.Opera"),
	vivaldi: join(HOME, "Library", "Caches", "Vivaldi"),
	/** from autocleanmac */
	tor: join(HOME, "Library", "Caches", "TorBrowser-Data"),
	npm: join(HOME, ".npm", "_cacache"),
	yarn: join(HOME, "Library", "Caches", "Yarn"),
	pnpm: join(HOME, "Library", "pnpm", "store"),
	bun: join(HOME, ".bun", "install", "cache"),
	pip: join(HOME, ".cache", "pip"),
	poetry: join(HOME, "Library", "Caches", "pypoetry"),
	pipenv: join(HOME, ".cache", "pipenv"),
	virtualenvs: join(HOME, ".local", "share", "virtualenvs"),
	cargo: join(HOME, ".cargo", "registry"),
	cargoGit: join(HOME, ".cargo", "git"),
	goBuild: join(HOME, "Library", "Caches", "go-build"),
	goMod: join(HOME, "go", "pkg", "mod"),
	gradle: join(HOME, ".gradle", "caches"),
	cocoapods: join(HOME, "Library", "Caches", "CocoaPods"),
	xcodeDerived: join(HOME, "Library", "Developer", "Xcode", "DerivedData"),
	xcodeArchives: join(HOME, "Library", "Developer", "Xcode", "Archives"),
	xcodeSimCache: join(HOME, "Library", "Developer", "CoreSimulator", "Caches"),
	xcodeDevice: join(HOME, "Library", "Developer", "Xcode", "iOS DeviceSupport"),
	androidCache: join(HOME, ".android", "cache"),
	androidSdkDl: join(HOME, "Library", "Android", "sdk", ".downloadIntermediates"),
	jetbrainsCaches: join(HOME, "Library", "Caches", "JetBrains"),
	jetbrainsLogs: join(HOME, "Library", "Logs", "JetBrains"),
	nuget: join(HOME, ".nuget", "packages"),
	composer: join(HOME, ".composer", "cache"),
	adobeMedia: join(HOME, "Library", "Application Support", "Adobe", "Common", "Media Cache Files"),
	adobeCache: join(HOME, "Library", "Caches", "Adobe"),
	adobePhotoshop: join(HOME, "Library", "Caches", "Adobe", "Photoshop"),
	adobePremiere: join(HOME, "Library", "Caches", "Adobe", "Premiere Pro"),
	adobeAfterEffects: join(HOME, "Library", "Caches", "Adobe", "After Effects"),
	steam: join(HOME, "Library", "Application Support", "Steam", "appcache"),
	/** Lark / Feishu regenerable bulk (not the whole LarkShell tree). */
	larkSdkStorage: join(HOME, "Library", "Application Support", "LarkShell", "sdk_storage"),
	larkAha: join(HOME, "Library", "Application Support", "LarkShell", "aha"),
	larkCodeCache: join(HOME, "Library", "Application Support", "LarkShell", "CodeCache"),
	larkSandboxRuntime: join(HOME, "Library", "Application Support", "LarkShell", "sandbox_runtime"),
	discord: join(HOME, "Library", "Application Support", "discord", "Cache"),
	spotify: join(HOME, "Library", "Caches", "com.spotify.client"),
	slack: join(HOME, "Library", "Containers", "com.tinyspeck.slackmacgap", "Data", "Library", "Caches"),
	zoom: join(HOME, "Library", "Caches", "us.zoom.xos"),
	teams: join(HOME, "Library", "Containers", "com.microsoft.teams2", "Data", "Library", "Caches"),
	telegram: join(HOME, "Library", "Group Containers", "6N38VWS5BX.ru.keepcoder.Telegram"),
	whatsapp: join(HOME, "Library", "Containers", "net.whatsapp.WhatsApp", "Data", "Library", "Caches"),
	obsidian: join(HOME, "Library", "Application Support", "obsidian", "Cache"),
	dropbox: join(HOME, "Library", "Caches", "Dropbox"),
	gdrive: join(HOME, "Library", "Caches", "com.google.drivefs"),
	/** CN apps from autocleanmac — cache/logs only, never chat media */
	wechatCache: join(HOME, "Library", "Containers", "com.tencent.xinWeChat", "Data", "Library", "Caches"),
	wechatLogs: join(HOME, "Library", "Containers", "com.tencent.xinWeChat", "Data", "Library", "Logs"),
	qqCache: join(HOME, "Library", "Containers", "com.tencent.qq", "Data", "Library", "Caches"),
	wpsCache: join(HOME, "Library", "Containers", "com.kingsoft.wpsoffice.mac", "Data", "Library", "Caches"),
	officeFileCache: join(HOME, "Library", "Group Containers", "UBF8T346G9.Office", "OfficeFileCache"),
	crashReporter: join(HOME, "Library", "Application Support", "CrashReporter"),
	quicklook: join(HOME, "Library", "Caches", "com.apple.QuickLook.thumbnailcache"),
	fonts: join(HOME, "Library", "Caches", "com.apple.ATS"),
	loginItems: join(HOME, "Library", "Preferences", "com.apple.loginitems.plist")
};
/** Caches that belong to dedicated scanners — skip in generic user-cache sweep. */
const RESERVED_CACHE_NAMES = /* @__PURE__ */ new Set([
	"Google",
	"com.apple.Safari",
	"Firefox",
	"company.thebrowser.Browser",
	"com.microsoft.edgemac",
	"Microsoft Edge",
	"BraveSoftware",
	"Chromium",
	"com.operasoftware.Opera",
	"Vivaldi",
	"TorBrowser-Data",
	"Yarn",
	"CocoaPods",
	"JetBrains",
	"Homebrew",
	"Adobe",
	"Dropbox",
	"com.google.drivefs",
	"com.spotify.client",
	"us.zoom.xos",
	"com.apple.QuickLook.thumbnailcache",
	"com.apple.ATS"
]);
// src/lib/app-match.ts
/** Application Support folder names that must never be treated as uninstall orphans. */
const PROTECTED_APP_SUPPORT = /* @__PURE__ */ new Set([
	"MobileSync",
	"CallHistoryDB",
	"CallHistoryTransactions",
	"Knowledge",
	"AddressBook",
	"Apple",
	"iCloud",
	"CloudDocs",
	"SyncServices",
	"com.apple.sharedfilelist",
	"CrashReporter"
]);
/** Folder name (lower) → alternate app name tokens that count as “still installed”. */
const APP_SUPPORT_ALIASES = {
	larkshell: [
		"lark",
		"feishu",
		"飞书",
		"larkshell",
		"bytedance"
	],
	steam: ["steam"],
	discord: ["discord"],
	spotify: ["spotify"],
	telegram: ["telegram"],
	slack: ["slack"],
	zoom: ["zoom"],
	obs: ["obs"],
	obsidian: ["obsidian"],
	docker: ["docker"],
	"code": [
		"visual studio code",
		"code",
		"cursor"
	]
};
async function installedAppNames() {
	const names = /* @__PURE__ */ new Set();
	for (const root of [P.applications, P.userApplications]) {
		if (!await exists(root)) continue;
		try {
			for (const name of await readdir(root)) {
				if (!name.endsWith(".app")) continue;
				const base = name.slice(0, -4).toLowerCase();
				names.add(base);
				const plist = join(root, name, "Contents", "Info.plist");
				if (!await exists(plist)) continue;
				try {
					const xml = await readFile(plist, "utf8");
					for (const key of [
						"CFBundleName",
						"CFBundleDisplayName",
						"CFBundleExecutable"
					]) {
						const m = xml.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`));
						if (m?.[1]) names.add(m[1].toLowerCase());
					}
				} catch {}
			}
		} catch {}
	}
	return names;
}
/** True if an installed app likely owns this Application Support folder. */
function appSupportFolderHasApp(folder, installed) {
	const n = folder.toLowerCase();
	if (PROTECTED_APP_SUPPORT.has(folder) || n.startsWith("com.apple.")) return true;
	if (installed.has(n)) return true;
	if (APP_SUPPORT_ALIASES[n]?.some((a) => {
		if (installed.has(a)) return true;
		if (a.length < 4) return false;
		return [...installed].some((i) => i.length >= 4 && (i.includes(a) || a.includes(i)));
	})) return true;
	for (const a of installed) {
		if (a.length < 4) continue;
		if (n.includes(a) || a.includes(n)) return true;
	}
	return false;
}
// src/lib/ollama.ts
function blobPath(digest) {
	const id = digest.replace("sha256:", "sha256-");
	return join(P.ollamaModels, "blobs", id);
}
function digestsFromManifest(json) {
	const out = /* @__PURE__ */ new Set();
	const walk = (node) => {
		if (!node || typeof node !== "object") return;
		if (Array.isArray(node)) {
			for (const x of node) walk(x);
			return;
		}
		const o = node;
		if (typeof o.digest === "string" && o.digest.startsWith("sha256:")) out.add(o.digest);
		for (const v of Object.values(o)) walk(v);
	};
	walk(json);
	return [...out];
}
/** List local Ollama models from manifests (works even if `ollama serve` is down). */
async function listOllamaModels() {
	const library = join(P.ollamaModels, "manifests", "registry.ollama.ai", "library");
	if (!await exists(library)) return [];
	const models = [];
	let modelDirs = [];
	try {
		modelDirs = await readdir(library);
	} catch {
		return [];
	}
	for (const model of modelDirs) {
		const modelRoot = join(library, model);
		let tags = [];
		try {
			tags = await readdir(modelRoot);
		} catch {
			continue;
		}
		for (const tag of tags) {
			const manifestPath = join(modelRoot, tag);
			try {
				if (!(await stat(manifestPath)).isFile()) continue;
				const raw = await readFile(manifestPath, "utf8");
				const digests = digestsFromManifest(JSON.parse(raw));
				let size = 0;
				for (const d of digests) try {
					size += (await stat(blobPath(d))).size;
				} catch {}
				models.push({
					name: `${model}:${tag}`,
					manifestPath,
					size,
					digests
				});
			} catch {}
		}
	}
	return models.sort((a, b) => b.size - a.size);
}
/** Collect digests still referenced by remaining manifests. */
async function allReferencedDigests(exceptManifest) {
	const refs = /* @__PURE__ */ new Set();
	const models = await listOllamaModels();
	for (const m of models) {
		if (exceptManifest && m.manifestPath === exceptManifest) continue;
		for (const d of m.digests) refs.add(d);
	}
	return refs;
}
/**
* Remove one model. Prefer `ollama rm` when the daemon is up; otherwise delete
* manifest + unreferenced blobs under ~/.ollama/models.
*/
async function removeOllamaModel(name) {
	const hit = (await listOllamaModels()).find((m) => m.name === name);
	if (!hit) return `unknown model: ${name}`;
	if (spawnSync("ollama", ["rm", name], {
		encoding: "utf8",
		timeout: 6e4
	}).status === 0) return null;
	try {
		const keep = await allReferencedDigests(hit.manifestPath);
		await rm(hit.manifestPath, { force: true });
		for (const d of hit.digests) {
			if (keep.has(d)) continue;
			try {
				await rm(blobPath(d), { force: true });
			} catch {}
		}
		return null;
	} catch (e) {
		return e instanceof Error ? e.message : String(e);
	}
}
// src/lib/clean-tiers.ts
const FALLBACK = {
	quick: [
		"trash",
		"temp",
		"browser",
		"user-cache",
		"home-cache",
		"user-logs",
		"homebrew",
		"launch-orphans",
		"rebuildable",
		"apps",
		"purgeable"
	],
	moderate: [
		"finder",
		"dev",
		"mail-backups",
		"app-support-orphans",
		"container-orphans",
		"group-container-orphans",
		"root-orphans"
	],
	risky: [
		"installer",
		"leftovers",
		"docker",
		"large-files",
		"ios-backups",
		"mail-attachments",
		"document-versions",
		"duplicates",
		"ml-models"
	],
	riskyOrder: [
		"duplicates",
		"large-files",
		"installer",
		"ios-backups",
		"ml-models",
		"leftovers",
		"mail-attachments",
		"document-versions"
	],
	optIn: ["finder", "root-orphans"],
	homeCacheMlSkip: [
		"huggingface",
		"torch",
		"mlx",
		"llama.cpp",
		"llama-cpp",
		"gpt4all",
		"lm-studio",
		"lmstudio",
		"whisper",
		"huggingface_hub",
		"transformers",
		"diffusers"
	]
};
function moduleDirs$1() {
	const dirs = [];
	if (process.argv[1]) dirs.push(dirname(process.argv[1]));
	try {
		const d = globalThis.__dirname;
		if (d) dirs.push(d);
	} catch {}
	try {
		const u = import.meta.url;
		if (u) dirs.push(dirname(fileURLToPath(u)));
	} catch {}
	dirs.push(process.cwd());
	return [...new Set(dirs.filter(Boolean))];
}
function loadTiers() {
	const candidates = [];
	for (const dir of moduleDirs$1()) candidates.push(join(dir, "clean-tiers.json"), join(dir, "shared", "clean-tiers.json"), join(dir, "../shared", "clean-tiers.json"), join(dir, "../../shared", "clean-tiers.json"));
	candidates.push(join(process.cwd(), "shared/clean-tiers.json"));
	for (const p of candidates) try {
		return JSON.parse(readFileSync(p, "utf8"));
	} catch {}
	return FALLBACK;
}
const tiers = loadTiers();
const QUICK_CATEGORIES = tiers.quick;
const MODERATE_CATEGORIES = tiers.moderate;
const RISKY_CATEGORIES = tiers.risky;
tiers.riskyOrder;
const OPT_IN_CATEGORIES = new Set(tiers.optIn ?? FALLBACK.optIn);
const HOME_CACHE_ML_SKIP_FROM_TIERS = new Set(tiers.homeCacheMlSkip.map((s) => s.toLowerCase()));
/** Default checkbox state in Clean… — risky + optIn stay unchecked. */
function isCleanDefaultSelected(id, risk) {
	return risk !== "risky" && !OPT_IN_CATEGORIES.has(id);
}
function defaultCategories$1(includeRisky = false) {
	return includeRisky ? [
		...QUICK_CATEGORIES,
		...MODERATE_CATEGORIES,
		...RISKY_CATEGORIES
	] : [...QUICK_CATEGORIES, ...MODERATE_CATEGORIES];
}
// src/lib/ml-stores.ts
/** ~/.cache names that belong to ML weights — never Quick Clean via home-cache. */
const HOME_CACHE_ML_SKIP = HOME_CACHE_ML_SKIP_FROM_TIERS;
function expandHome(p) {
	if (p.startsWith("~/")) return join(HOME, p.slice(2));
	if (p === "~") return HOME;
	return p;
}
function moduleDirs() {
	const dirs = [];
	if (process.argv[1]) dirs.push(dirname(process.argv[1]));
	try {
		const d = globalThis.__dirname;
		if (d) dirs.push(d);
	} catch {}
	try {
		const u = import.meta.url;
		if (u) dirs.push(dirname(fileURLToPath(u)));
	} catch {}
	dirs.push(process.cwd());
	return [...new Set(dirs.filter(Boolean))];
}
function loadMlRoots() {
	const candidates = [];
	for (const dir of moduleDirs()) candidates.push(join(dir, "ml-path-roots.json"), join(dir, "shared", "ml-path-roots.json"), join(dir, "../shared", "ml-path-roots.json"), join(dir, "../../shared", "ml-path-roots.json"));
	candidates.push(join(process.cwd(), "shared/ml-path-roots.json"));
	for (const p of candidates) try {
		return JSON.parse(readFileSync(p, "utf8"));
	} catch {}
	return {
		dirChildren: [],
		wholeDirs: [],
		huggingfaceHub: "~/.cache/huggingface/hub",
		exts: [
			".gguf",
			".bin",
			".safetensors",
			".mlx"
		]
	};
}
async function dirSizeIfExists(path, minBytes = 1048576) {
	if (!await exists(path)) return 0;
	try {
		const size = await getSize(path);
		return size >= minBytes ? size : 0;
	} catch {
		return 0;
	}
}
/** HuggingFace hub repos: ~/.cache/huggingface/hub/models--org--name */
async function listHuggingFaceHub(hubRel) {
	const hub = expandHome(hubRel);
	if (!await exists(hub)) return [];
	const out = [];
	let names = [];
	try {
		names = await readdir(hub);
	} catch {
		return [];
	}
	for (const name of names) {
		if (!name.startsWith("models--")) continue;
		const path = join(hub, name);
		try {
			if (!(await stat(path)).isDirectory()) continue;
		} catch {
			continue;
		}
		const size = await dirSizeIfExists(path, 1048576);
		if (!size) continue;
		const pretty = name.replace(/^models--/, "").replace(/--/g, "/");
		out.push({
			id: path,
			label: `HuggingFace · ${pretty}`,
			path,
			size
		});
	}
	return out;
}
async function listUnderRoot(root, labelPrefix, exts) {
	if (!await exists(root)) return [];
	const out = [];
	let names = [];
	try {
		names = await readdir(root);
	} catch {
		return [];
	}
	for (const name of names) {
		if (name.startsWith(".")) continue;
		const path = join(root, name);
		try {
			const s = await stat(path);
			if (s.isDirectory()) {
				const size = await dirSizeIfExists(path, 8388608);
				if (!size) continue;
				out.push({
					id: path,
					label: `${labelPrefix} · ${name}`,
					path,
					size
				});
			} else if (s.isFile()) {
				const lower = name.toLowerCase();
				if (!exts.some((e) => lower.endsWith(e))) continue;
				if (s.size < 8388608) continue;
				out.push({
					id: path,
					label: `${labelPrefix} · ${name}`,
					path,
					size: s.size
				});
			}
		} catch {}
	}
	return out;
}
async function wholeDir(path, label, minBytes = 8388608) {
	const size = await dirSizeIfExists(path, minBytes);
	if (!size) return [];
	return [{
		id: path,
		label,
		path,
		size
	}];
}
/**
* All local LLM / weight stores we know about.
* Opt-in only (risk: risky) — never Quick Clean.
*/
async function listAllMlTargets() {
	const cfg = loadMlRoots();
	const chunks = [];
	const ollama = await listOllamaModels();
	chunks.push(ollama.filter((m) => m.size >= 1048576).map((m) => ({
		id: `ollama:${m.name}`,
		label: `Ollama · ${m.name}`,
		path: `ollama:${m.name}`,
		size: m.size
	})));
	chunks.push(await listHuggingFaceHub(cfg.huggingfaceHub));
	for (const group of cfg.dirChildren) for (const root of group.roots) chunks.push(await listUnderRoot(expandHome(root), group.prefix, cfg.exts));
	for (const w of cfg.wholeDirs) chunks.push(await wholeDir(expandHome(w.path), w.label, w.minBytes ?? 8388608));
	const seen = /* @__PURE__ */ new Set();
	const out = [];
	for (const list of chunks) for (const t of list) {
		if (seen.has(t.path)) continue;
		seen.add(t.path);
		out.push(t);
	}
	return out.filter((t) => t.size >= 1048576).sort((a, b) => b.size - a.size);
}
async function mlTargetsAsCleanableItems() {
	return (await listAllMlTargets()).map((t) => ({
		path: t.path,
		size: t.size,
		name: t.label,
		isDirectory: !t.path.startsWith("ollama:") && !/\.(gguf|bin|safetensors)$/i.test(t.path),
		risk: "risky",
		category: "ml-models",
		rebuildable: true,
		note: "默认不勾选；删后需重新下载模型"
	}));
}
// src/lib/i18n.ts
const en = {
	"cli.description": "macOS cleaner (Intel / Apple Silicon) — scan, select, then clean",
	"cmd.scan": "Scan only (read-only)",
	"cmd.clean": "Scan, select categories, then clean",
	"cmd.analyze": "Disk analysis",
	"cmd.status": "System status",
	"cmd.uninstall": "Uninstall apps / find leftovers",
	"cmd.system": "System maintenance",
	"cmd.history": "Operation history",
	"cmd.categories": "List categories",
	"cmd.agent": "Agent plan JSON (read-only)",
	"cmd.doctor": "Architecture check",
	"cmd.menubar": "Menu bar app (scan / clean dropdown)",
	"cmd.update": "Update CLI + menu bar from GitHub Releases",
	"cmd.dnsBlock": "DNS domain block (hosts)",
	"update.title": "Updating macctl from GitHub…",
	"update.done": "Update finished. Menu bar relaunches itself when a newer build is available.",
	"update.fail": "Update failed.",
	"opt.menubarBuild": "Rebuild MacctlMenu.app",
	"opt.category": "Limit to one category",
	"opt.categories": "Comma-separated categories",
	"opt.all": "Select all scanned categories (no checkbox)",
	"opt.risky": "Include risky categories",
	"opt.verbose": "List largest items",
	"opt.json": "JSON output",
	"opt.yes": "Skip confirmation",
	"opt.dryRun": "Preview only, do not delete",
	"scan.scanning": "Scanning…",
	"scan.scanningCat": "Scanning · {name}",
	"scan.platform": "Platform: {chip} · {arch} · macOS {version}",
	"scan.results": "Scan results",
	"scan.itemsGroup": "{count} items · {group}",
	"scan.estimate": "Estimated reclaimable (logical size)",
	"scan.largest": "Largest items",
	"scan.tipRisky": "Tip: add --risky to include installers, leftovers, iOS backups, large files, etc.",
	"scan.apfsNote": "Total estimate {size} (APFS reclaimable space may be less)",
	"scan.empty": "Nothing to clean.\n",
	"clean.selectTitle": "Select categories to clean (space toggle, enter confirm):",
	"clean.selectMessage": "Categories",
	"clean.itemMeta": "({count} items)",
	"clean.noneSelected": "No categories selected. Nothing cleaned.\n",
	"clean.confirm": "Delete {count} items (~{size})?",
	"clean.cancelled": "Cancelled.\n",
	"clean.dryRun": "Dry-run only. Drop --dry-run to delete after selection.\n",
	"clean.deleting": "Deleting…",
	"clean.deletingPath": "Deleting · {path}",
	"clean.done": "Deleted {count} items, freed ~{size}",
	"clean.failed": "Failed {count} items",
	"clean.nothing": "Nothing to clean.\n",
	"risk.safe": "safe",
	"risk.moderate": "moderate",
	"risk.risky": "risky",
	"categories.title": "macctl categories",
	"categories.legend": "Risk: ● safe  ● moderate  ● risky (needs --risky)",
	"doctor.title": "macctl doctor",
	"doctor.supported": "Supported:",
	"agent.stderr": "(stderr) Agents must not delete; show the plan and wait for approval before clean -y",
	"group.systemJunk": "System junk",
	"group.browser": "Browser",
	"group.dev": "Development",
	"group.apps": "Apps",
	"group.storage": "Storage",
	"group.backup": "Backups",
	"group.maintain": "Maintenance",
	"cat.trash": "Trash",
	"cat.temp": "Temp files",
	"cat.user-cache": "User caches",
	"cat.user-logs": "User logs",
	"cat.browser": "Browser caches",
	"cat.dev": "Dev caches",
	"cat.apps": "App caches",
	"cat.finder": "Finder junk",
	"cat.installer": "Old installers",
	"cat.leftovers": "Uninstall leftovers",
	"cat.homebrew": "Homebrew",
	"cat.docker": "Docker reclaimable",
	"cat.large-files": "Large files",
	"cat.ios-backups": "iOS backups",
	"cat.mail-attachments": "Mail attachments",
	"cat.document-versions": "Document versions",
	"cat.duplicates": "Duplicates",
	"cat.launch-orphans": "Orphan launch agents",
	"cat.app-support-orphans": "Uninstalled app data",
	"cat.container-orphans": "Orphan app containers",
	"cat.group-container-orphans": "Orphan group containers",
	"cat.root-orphans": "Root-owned leftovers",
	"cat.home-cache": "Home ~/.cache",
	"cat.mail-backups": "Mail backups",
	"cat.rebuildable": "Rebuildable system data",
	"cat.ml-models": "Local LLM models",
	"cat.purgeable": "Free disk & memory",
	"desc.trash": "~/.Trash",
	"desc.temp": "/tmp and user temp",
	"desc.user-cache": "~/Library/Caches (excluding browser/dev)",
	"desc.user-logs": "~/Library/Logs",
	"desc.browser": "Safari/Chrome/Firefox/Edge/Brave/Arc/Tor caches (no cookies/passwords)",
	"desc.dev": "npm/yarn/pnpm/bun, pip/pipenv/poetry, Cargo, Go, Xcode, Android, JetBrains…",
	"desc.apps": "WeChat/QQ/WPS/Office/Adobe/Steam/Teams/Discord/Spotify…",
	"desc.finder": "QuickLook, font caches, .DS_Store",
	"desc.installer": "Older DMG/PKG/ZIP in Downloads",
	"desc.leftovers": "Orphan Preferences + Saved Application State after uninstall",
	"desc.homebrew": "brew download cache (Intel + Apple Silicon prefixes)",
	"desc.docker": "Preview only; never touch Volumes",
	"desc.large-files": "Large files under user folders",
	"desc.ios-backups": "MobileSync local backups (user data)",
	"desc.mail-attachments": "Mail Downloads (container + legacy)",
	"desc.document-versions": "Document version stores (user + volume if readable)",
	"desc.duplicates": "Exact copies and similar titles in Downloads/Movies/Documents",
	"desc.launch-orphans": "LaunchAgents pointing at missing apps",
	"desc.app-support-orphans": "Application Support folders with no matching installed app",
	"desc.container-orphans": "Library/Containers sandboxes with no matching installed app",
	"desc.group-container-orphans": "Group Containers with no matching installed app",
	"desc.root-orphans": "Leftovers owned by root/other uid (administrator delete)",
	"desc.home-cache": "~/.cache (codex-runtimes, uv, pip helpers, …)",
	"desc.mail-backups": "~/Library/Mail.backup* migration leftovers",
	"desc.rebuildable": "Photos analysis / media artwork caches that rebuild",
	"desc.ml-models": "Local LLM weights (Ollama/HF/LM Studio/…; opt-in per item)"
};
const zh = {
	"cli.description": "macOS 清理工具（Intel / Apple Silicon）— 先扫描，勾选后再清理",
	"cmd.scan": "仅扫描（只读）",
	"cmd.clean": "扫描 → 勾选分类 → 确认清理",
	"cmd.analyze": "磁盘分析",
	"cmd.status": "系统状态",
	"cmd.uninstall": "卸载应用 / 查残留",
	"cmd.system": "系统维护",
	"cmd.history": "操作历史",
	"cmd.categories": "分类列表",
	"cmd.agent": "Agent 计划 JSON（只读）",
	"cmd.doctor": "架构检查",
	"cmd.menubar": "菜单栏（下拉扫描 / 清理）",
	"cmd.update": "从 GitHub Release 更新 CLI 与菜单栏",
	"cmd.dnsBlock": "DNS 域名拦截（hosts）",
	"update.title": "正在从 GitHub 更新 macctl…",
	"update.done": "更新完成。有新菜单栏版本时会自行替换并重启。",
	"update.fail": "更新失败。",
	"opt.menubarBuild": "重新编译 MacctlMenu.app",
	"opt.category": "只处理一个分类",
	"opt.categories": "逗号分隔多个分类",
	"opt.all": "全选已扫到的分类（跳过勾选）",
	"opt.risky": "包含高风险分类",
	"opt.verbose": "列出最大条目",
	"opt.json": "JSON 输出",
	"opt.yes": "跳过确认",
	"opt.dryRun": "只预览不删除",
	"scan.scanning": "扫描中…",
	"scan.scanningCat": "扫描中 · {name}",
	"scan.platform": "平台: {chip} · {arch} · macOS {version}",
	"scan.results": "扫描结果",
	"scan.itemsGroup": "{count} 项 · {group}",
	"scan.estimate": "可清理估算（逻辑大小）",
	"scan.largest": "最大条目",
	"scan.tipRisky": "提示: 加 --risky 可包含安装包、卸载残留、iOS 备份、大文件等",
	"scan.apfsNote": "合计估算 {size}（APFS 实际可释放空间可能更少）",
	"scan.empty": "没有可清理项。\n",
	"clean.selectTitle": "勾选要清理的分类（空格切换，回车确认）：",
	"clean.selectMessage": "分类",
	"clean.itemMeta": "（{count} 项）",
	"clean.noneSelected": "未选择分类，未清理。\n",
	"clean.confirm": "删除 {count} 项（约 {size}）？",
	"clean.cancelled": "已取消。\n",
	"clean.dryRun": "仅预览。去掉 --dry-run 并勾选后才会删除。\n",
	"clean.deleting": "正在删除…",
	"clean.deletingPath": "正在删除 · {path}",
	"clean.done": "已删除 {count} 项，估算释放 {size}",
	"clean.failed": "失败 {count} 项",
	"clean.nothing": "没有可清理项。\n",
	"risk.safe": "安全",
	"risk.moderate": "中等",
	"risk.risky": "高风险",
	"categories.title": "macctl 分类",
	"categories.legend": "风险: ● 安全  ● 中等  ● 高风险（需 --risky）",
	"doctor.title": "macctl doctor",
	"doctor.supported": "受支持:",
	"agent.stderr": "（stderr）Agent 请勿直接删除；将计划展示给用户确认后再执行 clean -y",
	"group.systemJunk": "系统垃圾",
	"group.browser": "浏览器",
	"group.dev": "开发环境",
	"group.apps": "应用",
	"group.storage": "存储",
	"group.backup": "备份",
	"group.maintain": "系统维护",
	"cat.trash": "废纸篓",
	"cat.temp": "临时文件",
	"cat.user-cache": "用户缓存",
	"cat.user-logs": "用户日志",
	"cat.browser": "浏览器缓存",
	"cat.dev": "开发缓存",
	"cat.apps": "应用缓存",
	"cat.finder": "Finder 垃圾",
	"cat.installer": "安装包残留",
	"cat.leftovers": "卸载残留",
	"cat.homebrew": "Homebrew",
	"cat.docker": "Docker 可回收项",
	"cat.large-files": "大文件",
	"cat.ios-backups": "iOS 备份",
	"cat.mail-attachments": "邮件附件",
	"cat.document-versions": "文档版本",
	"cat.duplicates": "重复文件",
	"cat.launch-orphans": "孤儿启动项",
	"cat.app-support-orphans": "已卸载应用数据",
	"cat.container-orphans": "残留应用容器",
	"cat.group-container-orphans": "残留 Group Containers",
	"cat.root-orphans": "Root 属主残留",
	"cat.home-cache": "用户 ~/.cache",
	"cat.mail-backups": "邮件备份残留",
	"cat.rebuildable": "可重建系统数据",
	"cat.ml-models": "本地 LLM 模型",
	"cat.purgeable": "释放磁盘与内存",
	"desc.trash": "~/.Trash",
	"desc.temp": "/tmp 与用户临时目录",
	"desc.user-cache": "~/Library/Caches（排除浏览器与开发缓存）",
	"desc.user-logs": "~/Library/Logs",
	"desc.browser": "Safari/Chrome/Firefox/Edge/Brave/Arc/Tor 等缓存（不含 Cookie/密码）",
	"desc.dev": "npm/yarn/pnpm/bun、pip/pipenv/poetry、Cargo、Go、Xcode、Android、JetBrains…",
	"desc.apps": "微信/QQ/WPS/Office/Adobe/Steam/Teams/Discord/Spotify…",
	"desc.finder": "QuickLook、字体缓存、.DS_Store",
	"desc.installer": "Downloads 中较旧的 DMG/PKG/ZIP",
	"desc.leftovers": "已卸载应用留下的 Preferences 与 Saved Application State",
	"desc.homebrew": "brew 下载缓存（Intel 与 Apple Silicon 双前缀）",
	"desc.docker": "仅预览，不触碰 Volume",
	"desc.large-files": "用户目录下超过阈值的大文件预览",
	"desc.ios-backups": "MobileSync 本地备份（用户数据）",
	"desc.mail-attachments": "Mail Downloads（容器 + 旧路径）",
	"desc.document-versions": "文档版本库（用户目录 + 可读的卷级路径）",
	"desc.duplicates": "Downloads/影片/文档中的相同副本与相似片名（需人工确认）",
	"desc.launch-orphans": "指向不存在 App 的 LaunchAgents",
	"desc.app-support-orphans": "Application Support 下已无对应已安装 App 的目录",
	"desc.container-orphans": "Library/Containers 中无对应已安装 App 的沙盒",
	"desc.group-container-orphans": "Group Containers 中无对应已安装 App 的目录",
	"desc.root-orphans": "属主为 root/其他用户的残留（需管理员删除）",
	"desc.home-cache": "~/.cache（codex-runtimes、uv 等）",
	"desc.mail-backups": "~/Library/Mail.backup* 迁移备份残留",
	"desc.rebuildable": "照片分析 / 媒体封面等可重建缓存",
	"desc.ml-models": "本地 LLM 权重（按项勾选；不进 Quick）"
};
/** Thin overlays on English for common system languages. */
function overlay(base, extra) {
	return {
		...base,
		...extra
	};
}
const catalogs = {
	en,
	zh,
	ja: overlay(en, {
		"cli.description": "macOS クリーナー（Intel / Apple Silicon）— スキャンして選択して削除",
		"cmd.scan": "スキャンのみ（読み取り）",
		"cmd.clean": "スキャン → 選択 → クリーン",
		"cmd.menubar": "メニューバー",
		"scan.scanning": "スキャン中…",
		"scan.results": "スキャン結果",
		"scan.estimate": "回収見込み（論理サイズ）",
		"clean.selectTitle": "削除するカテゴリを選択（スペースで切替、Enter で確定）：",
		"clean.selectMessage": "カテゴリ",
		"clean.confirm": "{count} 項目を削除しますか（約 {size}）？",
		"clean.cancelled": "キャンセルしました。\n",
		"clean.done": "{count} 項目を削除、約 {size} 解放",
		"clean.nothing": "清掃対象なし。\n",
		"doctor.title": "macctl doctor"
	}),
	ko: overlay(en, {
		"cli.description": "macOS 정리 도구 (Intel / Apple Silicon) — 스캔 후 선택하여 삭제",
		"cmd.scan": "스캔만 (읽기 전용)",
		"cmd.clean": "스캔 → 선택 → 정리",
		"cmd.menubar": "메뉴 막대",
		"scan.scanning": "스캔 중…",
		"scan.results": "스캔 결과",
		"scan.estimate": "확보 예상 (논리 크기)",
		"clean.selectTitle": "정리할 분류 선택 (스페이스 토글, Enter 확인):",
		"clean.selectMessage": "분류",
		"clean.confirm": "{count}개 항목을 삭제할까요 (약 {size})?",
		"clean.cancelled": "취소됨.\n",
		"clean.done": "{count}개 삭제, 약 {size} 확보",
		"clean.nothing": "정리할 항목 없음.\n"
	}),
	fr: overlay(en, {
		"cli.description": "Nettoyeur macOS (Intel / Apple Silicon) — analyser, choisir, nettoyer",
		"cmd.scan": "Analyser seulement (lecture seule)",
		"cmd.clean": "Analyser → choisir → nettoyer",
		"cmd.menubar": "Barre de menu",
		"scan.scanning": "Analyse…",
		"scan.results": "Résultats",
		"scan.estimate": "Espace récupérable estimé (taille logique)",
		"clean.selectTitle": "Choisir les catégories (espace pour basculer, entrée pour confirmer) :",
		"clean.selectMessage": "Catégories",
		"clean.confirm": "Supprimer {count} éléments (~{size}) ?",
		"clean.cancelled": "Annulé.\n",
		"clean.done": "{count} éléments supprimés, ~{size} libérés",
		"clean.nothing": "Rien à nettoyer.\n"
	}),
	de: overlay(en, {
		"cli.description": "macOS-Reiniger (Intel / Apple Silicon) — scannen, auswählen, löschen",
		"cmd.scan": "Nur scannen (nur lesen)",
		"cmd.clean": "Scannen → auswählen → reinigen",
		"cmd.menubar": "Menüleiste",
		"scan.scanning": "Scanne…",
		"scan.results": "Scan-Ergebnisse",
		"scan.estimate": "Schätzbar freigebbar (logische Größe)",
		"clean.selectTitle": "Kategorien wählen (Leertaste umschalten, Enter bestätigen):",
		"clean.selectMessage": "Kategorien",
		"clean.confirm": "{count} Einträge löschen (~{size})?",
		"clean.cancelled": "Abgebrochen.\n",
		"clean.done": "{count} gelöscht, ~{size} freigegeben",
		"clean.nothing": "Nichts zu reinigen.\n"
	}),
	es: overlay(en, {
		"cli.description": "Limpiador macOS (Intel / Apple Silicon) — escanear, elegir, limpiar",
		"cmd.scan": "Solo escanear (solo lectura)",
		"cmd.clean": "Escanear → elegir → limpiar",
		"cmd.menubar": "Barra de menú",
		"scan.scanning": "Escaneando…",
		"scan.results": "Resultados",
		"scan.estimate": "Recuperable estimado (tamaño lógico)",
		"clean.selectTitle": "Elegir categorías (espacio para cambiar, enter para confirmar):",
		"clean.selectMessage": "Categorías",
		"clean.confirm": "¿Eliminar {count} elementos (~{size})?",
		"clean.cancelled": "Cancelado.\n",
		"clean.done": "Eliminados {count}, liberados ~{size}",
		"clean.nothing": "Nada que limpiar.\n"
	})
};
const GROUP_KEY = {
	"系统垃圾": "group.systemJunk",
	"浏览器": "group.browser",
	"开发环境": "group.dev",
	"应用": "group.apps",
	"存储": "group.storage",
	"备份": "group.backup",
	"系统维护": "group.maintain",
	"System junk": "group.systemJunk",
	Browser: "group.browser",
	Development: "group.dev",
	Apps: "group.apps",
	Storage: "group.storage",
	Backups: "group.backup",
	Maintenance: "group.maintain"
};
let cached = null;
function safeDefaults(domain, key) {
	try {
		return execFileSync("/usr/bin/defaults", [
			"read",
			"-g",
			key
		], {
			encoding: "utf8",
			timeout: 2e3
		}).trim();
	} catch {
		return "";
	}
}
function primaryLang(raw) {
	const s = raw.toLowerCase().replace(/_/g, "-").trim();
	if (!s || s === "c" || s.startsWith("c.")) return null;
	if (s.startsWith("zh")) return "zh";
	return s.match(/^([a-z]{2,3})/)?.[1] ?? null;
}
/** Prefer macOS UI language, then LANG; override with MACCTL_LANG=<code>. */
function detectLocale() {
	if (cached) return cached;
	const override = (process.env.MACCTL_LANG || process.env.macctl_lang || "").trim().toLowerCase();
	if (override) {
		const p = primaryLang(override);
		if (p) return cached = catalogs[p] ? p : p.startsWith("zh") ? "zh" : p;
	}
	const m = safeDefaults("NSGlobalDomain", "AppleLanguages").match(/"([a-z]{2,3}(?:-[A-Za-z0-9]+)?)"/i);
	if (m?.[1]) {
		const p = primaryLang(m[1]);
		if (p) return cached = catalogs[p] ? p : "en";
	}
	const appleLocale = safeDefaults("NSGlobalDomain", "AppleLocale");
	{
		const p = primaryLang(appleLocale);
		if (p) return cached = catalogs[p] ? p : "en";
	}
	for (const key of [
		"LC_ALL",
		"LC_MESSAGES",
		"LANG"
	]) {
		const p = primaryLang(process.env[key] || "");
		if (p) return cached = catalogs[p] ? p : "en";
	}
	return cached = "en";
}
function t(key, vars) {
	const locale = detectLocale();
	let s = catalogs[locale]?.[key] ?? catalogs.en[key] ?? key;
	if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
	return s;
}
function categoryName(id) {
	return t(`cat.${id}`);
}
function categoryDesc(id) {
	return t(`desc.${id}`);
}
function groupName(group) {
	const key = GROUP_KEY[group];
	return key ? t(key) : group;
}
// src/scanners/index.ts
var scanners_exports = /* @__PURE__ */ __exportAll({ scanCategory: () => scanCategory });
function defaultCategories(includeRisky = false) {
	return defaultCategories$1(includeRisky);
}
async function scanAll(options = {}) {
	return (await mapPool(options.categories?.length ? options.categories : defaultCategories(options.includeRisky), 4, async (id) => {
		options.onProgress?.(categoryName(id));
		return scanCategory(id, options);
	})).flat().sort((a, b) => b.size - a.size);
}
async function scanCategory(id, options = {}) {
	switch (id) {
		case "trash": return named([{
			name: "Trash",
			path: P.trash,
			category: id,
			risk: "safe",
			rebuildable: true,
			emptyOnly: true
		}]);
		case "temp": return scanTemp();
		case "user-cache": return scanUserCache();
		case "user-logs": return named([{
			name: "User Logs",
			path: P.logs,
			category: id,
			risk: "moderate",
			rebuildable: true,
			emptyOnly: true
		}]);
		case "browser": return named([
			{
				name: "Chrome Cache",
				path: P.chrome,
				category: id,
				risk: "safe",
				rebuildable: true,
				note: "no cookies/passwords"
			},
			{
				name: "Safari Cache",
				path: P.safari,
				category: id,
				risk: "safe",
				rebuildable: true
			},
			{
				name: "Firefox Cache",
				path: P.firefox,
				category: id,
				risk: "safe",
				rebuildable: true
			},
			{
				name: "Arc Cache",
				path: P.arc,
				category: id,
				risk: "safe",
				rebuildable: true
			},
			{
				name: "Edge Cache",
				path: P.edge,
				category: id,
				risk: "safe",
				rebuildable: true
			},
			{
				name: "Edge Cache (alt)",
				path: P.edgeAlt,
				category: id,
				risk: "safe",
				rebuildable: true
			},
			{
				name: "Brave Cache",
				path: P.brave,
				category: id,
				risk: "safe",
				rebuildable: true
			},
			{
				name: "Chromium Cache",
				path: P.chromium,
				category: id,
				risk: "safe",
				rebuildable: true
			},
			{
				name: "Opera Cache",
				path: P.opera,
				category: id,
				risk: "safe",
				rebuildable: true
			},
			{
				name: "Vivaldi Cache",
				path: P.vivaldi,
				category: id,
				risk: "safe",
				rebuildable: true
			},
			{
				name: "Tor Browser Cache",
				path: P.tor,
				category: id,
				risk: "safe",
				rebuildable: true
			}
		]);
		case "dev": return named([
			{
				name: "npm cache",
				path: P.npm,
				category: id,
				risk: "moderate",
				rebuildable: true
			},
			{
				name: "Yarn cache",
				path: P.yarn,
				category: id,
				risk: "moderate",
				rebuildable: true
			},
			{
				name: "pnpm store",
				path: P.pnpm,
				category: id,
				risk: "moderate",
				rebuildable: true
			},
			{
				name: "Bun cache",
				path: P.bun,
				category: id,
				risk: "moderate",
				rebuildable: true
			},
			{
				name: "pip cache",
				path: P.pip,
				category: id,
				risk: "moderate",
				rebuildable: true
			},
			{
				name: "Poetry cache",
				path: P.poetry,
				category: id,
				risk: "moderate",
				rebuildable: true
			},
			{
				name: "pipenv cache",
				path: P.pipenv,
				category: id,
				risk: "moderate",
				rebuildable: true
			},
			{
				name: "virtualenvs",
				path: P.virtualenvs,
				category: id,
				risk: "moderate",
				rebuildable: true,
				note: "pipenv virtualenvs"
			},
			{
				name: "Cargo registry",
				path: P.cargo,
				category: id,
				risk: "moderate",
				rebuildable: true
			},
			{
				name: "Cargo git",
				path: P.cargoGit,
				category: id,
				risk: "moderate",
				rebuildable: true
			},
			{
				name: "Go build cache",
				path: P.goBuild,
				category: id,
				risk: "moderate",
				rebuildable: true
			},
			{
				name: "Go modules",
				path: P.goMod,
				category: id,
				risk: "moderate",
				rebuildable: true
			},
			{
				name: "Gradle caches",
				path: P.gradle,
				category: id,
				risk: "moderate",
				rebuildable: true
			},
			{
				name: "CocoaPods",
				path: P.cocoapods,
				category: id,
				risk: "moderate",
				rebuildable: true
			},
			{
				name: "NuGet packages",
				path: P.nuget,
				category: id,
				risk: "moderate",
				rebuildable: true
			},
			{
				name: "Composer cache",
				path: P.composer,
				category: id,
				risk: "moderate",
				rebuildable: true
			},
			{
				name: "Xcode DerivedData",
				path: P.xcodeDerived,
				category: id,
				risk: "moderate",
				rebuildable: true
			},
			{
				name: "Xcode Archives",
				path: P.xcodeArchives,
				category: id,
				risk: "moderate",
				rebuildable: false,
				note: "may need keep"
			},
			{
				name: "Xcode Simulator Caches",
				path: P.xcodeSimCache,
				category: id,
				risk: "moderate",
				rebuildable: true
			},
			{
				name: "Xcode DeviceSupport",
				path: P.xcodeDevice,
				category: id,
				risk: "moderate",
				rebuildable: true
			},
			{
				name: "Android cache",
				path: P.androidCache,
				category: id,
				risk: "moderate",
				rebuildable: true
			},
			{
				name: "Android SDK downloads",
				path: P.androidSdkDl,
				category: id,
				risk: "moderate",
				rebuildable: true
			},
			{
				name: "JetBrains caches",
				path: P.jetbrainsCaches,
				category: id,
				risk: "moderate",
				rebuildable: true
			},
			{
				name: "JetBrains logs",
				path: P.jetbrainsLogs,
				category: id,
				risk: "moderate",
				rebuildable: true
			}
		]);
		case "apps": {
			const known = await named([
				{
					name: "Adobe Media Cache",
					path: P.adobeMedia,
					category: id,
					risk: "moderate",
					rebuildable: true
				},
				{
					name: "Adobe Cache",
					path: P.adobeCache,
					category: id,
					risk: "moderate",
					rebuildable: true
				},
				{
					name: "Adobe Photoshop Cache",
					path: P.adobePhotoshop,
					category: id,
					risk: "moderate",
					rebuildable: true
				},
				{
					name: "Adobe Premiere Cache",
					path: P.adobePremiere,
					category: id,
					risk: "moderate",
					rebuildable: true
				},
				{
					name: "Adobe After Effects Cache",
					path: P.adobeAfterEffects,
					category: id,
					risk: "moderate",
					rebuildable: true
				},
				{
					name: "WeChat Cache",
					path: P.wechatCache,
					category: id,
					risk: "moderate",
					rebuildable: true,
					emptyOnly: true,
					note: "cache only; chat media kept"
				},
				{
					name: "WeChat Logs",
					path: P.wechatLogs,
					category: id,
					risk: "moderate",
					rebuildable: true,
					emptyOnly: true
				},
				{
					name: "QQ Cache",
					path: P.qqCache,
					category: id,
					risk: "moderate",
					rebuildable: true,
					emptyOnly: true
				},
				{
					name: "WPS Cache",
					path: P.wpsCache,
					category: id,
					risk: "moderate",
					rebuildable: true,
					emptyOnly: true
				},
				{
					name: "Office File Cache",
					path: P.officeFileCache,
					category: id,
					risk: "moderate",
					rebuildable: true
				},
				{
					name: "CrashReporter",
					path: P.crashReporter,
					category: id,
					risk: "safe",
					rebuildable: true
				},
				{
					name: "Steam appcache",
					path: P.steam,
					category: id,
					risk: "moderate",
					rebuildable: true
				},
				{
					name: "Lark sdk_storage",
					path: P.larkSdkStorage,
					category: id,
					risk: "moderate",
					rebuildable: true,
					emptyOnly: true
				},
				{
					name: "Lark aha",
					path: P.larkAha,
					category: id,
					risk: "moderate",
					rebuildable: true,
					emptyOnly: true
				},
				{
					name: "Lark CodeCache",
					path: P.larkCodeCache,
					category: id,
					risk: "moderate",
					rebuildable: true,
					emptyOnly: true
				},
				{
					name: "Lark sandbox_runtime",
					path: P.larkSandboxRuntime,
					category: id,
					risk: "moderate",
					rebuildable: true,
					emptyOnly: true
				},
				{
					name: "Discord Cache",
					path: P.discord,
					category: id,
					risk: "moderate",
					rebuildable: true
				},
				{
					name: "Spotify Cache",
					path: P.spotify,
					category: id,
					risk: "moderate",
					rebuildable: true
				},
				{
					name: "Slack Cache",
					path: P.slack,
					category: id,
					risk: "moderate",
					rebuildable: true
				},
				{
					name: "Zoom Cache",
					path: P.zoom,
					category: id,
					risk: "moderate",
					rebuildable: true
				},
				{
					name: "Teams Cache",
					path: P.teams,
					category: id,
					risk: "moderate",
					rebuildable: true
				},
				{
					name: "WhatsApp Cache",
					path: P.whatsapp,
					category: id,
					risk: "moderate",
					rebuildable: true
				},
				{
					name: "Obsidian Cache",
					path: P.obsidian,
					category: id,
					risk: "moderate",
					rebuildable: true
				},
				{
					name: "Dropbox Cache",
					path: P.dropbox,
					category: id,
					risk: "moderate",
					rebuildable: true
				},
				{
					name: "Google Drive Cache",
					path: P.gdrive,
					category: id,
					risk: "moderate",
					rebuildable: true
				},
				{
					name: "Telegram data",
					path: P.telegram,
					category: id,
					risk: "moderate",
					rebuildable: false,
					emptyOnly: true,
					note: "may include media cache"
				}
			]);
			const support = await scanAppSupportCaches();
			const seen = new Set(known.map((i) => i.path));
			return [...known, ...support.filter((i) => !seen.has(i.path))];
		}
		case "ml-models": return mlTargetsAsCleanableItems();
		case "purgeable": return [{
			path: "action:purgeable",
			size: 0,
			name: "Free disk & memory",
			isDirectory: false,
			risk: "safe",
			category: "purgeable",
			rebuildable: true
		}];
		case "finder": return scanFinder();
		case "installer": return scanInstallers(options.installerDays ?? 30);
		case "leftovers": return scanLeftovers();
		case "homebrew": return scanHomebrew();
		case "docker": return scanDockerHint();
		case "large-files": return scanLargeFiles(options.minLargeBytes ?? 524288e3);
		case "ios-backups": return scanIosBackups();
		case "mail-attachments": return named([{
			name: "Mail Downloads",
			path: P.mailDownloads,
			category: id,
			risk: "risky",
			rebuildable: false,
			emptyOnly: true,
			note: "用户附件，勿当垃圾"
		}, {
			name: "Mail Downloads (legacy)",
			path: P.mailDownloadsLegacy,
			category: id,
			risk: "risky",
			rebuildable: false,
			emptyOnly: true,
			note: "用户附件，勿当垃圾"
		}]);
		case "document-versions": return named([{
			name: "Document Revisions",
			path: P.documentRevisions,
			category: id,
			risk: "risky",
			rebuildable: false,
			emptyOnly: true
		}, {
			name: "Document Revisions (volume)",
			path: P.documentRevisionsVolume,
			category: id,
			risk: "risky",
			rebuildable: false,
			emptyOnly: true,
			note: "may need FDA / root"
		}]);
		case "duplicates": return scanDuplicates();
		case "launch-orphans": return scanLaunchOrphans();
		case "app-support-orphans": return scanAppSupportOrphans();
		case "container-orphans": return scanContainerOrphans();
		case "group-container-orphans": return scanGroupContainerOrphans();
		case "root-orphans": return scanRootOrphans();
		case "home-cache": return scanHomeCache();
		case "mail-backups": return scanMailBackups();
		case "rebuildable": return named([{
			name: "Photos media analysis",
			path: P.mediaAnalysis,
			category: id,
			risk: "moderate",
			rebuildable: true,
			emptyOnly: true,
			note: "regenerates when Photos opens"
		}, {
			name: "Apple Media artwork cache",
			path: P.ampArtwork,
			category: id,
			risk: "moderate",
			rebuildable: true,
			emptyOnly: true
		}]);
		default: return [];
	}
}
async function scanTemp() {
	const items = await named([{
		name: "/tmp",
		path: P.tmp,
		category: "temp",
		risk: "safe",
		rebuildable: true,
		emptyOnly: true
	}]);
	try {
		const vols = await readdir("/Volumes");
		for (const vol of vols) {
			if (vol.startsWith(".")) continue;
			const trash = join("/Volumes", vol, ".Trashes");
			if (!await exists(trash)) continue;
			const size = await getSize(trash);
			if (size < 1048576) continue;
			items.push({
				path: trash,
				size,
				name: `Volume Trash · ${vol}`,
				isDirectory: true,
				risk: "safe",
				category: "temp",
				rebuildable: true,
				emptyOnly: true
			});
		}
	} catch {}
	return items;
}
/** App Support child Cache dirs from autocleanmac; shallow only. */
async function scanAppSupportCaches() {
	if (!await exists(P.appSupport)) return [];
	const out = [];
	try {
		for (const name of await readdir(P.appSupport)) {
			if (name.startsWith(".") || name === "MobileSync" || name === "CrashReporter") continue;
			const cache = join(P.appSupport, name, "Cache");
			if (!await exists(cache)) continue;
			const size = await getSize(cache);
			if (size < 1048576) continue;
			out.push({
				path: cache,
				size,
				name: `App Support Cache · ${name}`,
				isDirectory: true,
				risk: "moderate",
				category: "apps",
				rebuildable: true,
				emptyOnly: true
			});
		}
	} catch {}
	return out.sort((a, b) => b.size - a.size).slice(0, 25);
}
async function scanUserCache() {
	if (!await exists(P.caches)) return [];
	return (await mapPool((await readdir(P.caches)).filter((n) => !RESERVED_CACHE_NAMES.has(n) && !n.startsWith(".")), 8, async (name) => {
		const path = join(P.caches, name);
		try {
			const [size, s] = await Promise.all([getSize(path), stat(path)]);
			if (size < 1048576) return null;
			return {
				path,
				size,
				name: `Cache · ${name}`,
				isDirectory: s.isDirectory(),
				risk: "moderate",
				category: "user-cache",
				rebuildable: true
			};
		} catch {
			return null;
		}
	})).filter((x) => x !== null);
}
async function scanFinder() {
	const items = await named([{
		name: "QuickLook thumbnails",
		path: P.quicklook,
		category: "finder",
		risk: "safe",
		rebuildable: true
	}, {
		name: "Font caches",
		path: P.fonts,
		category: "finder",
		risk: "safe",
		rebuildable: true
	}]);
	for (const root of [
		HOME,
		P.downloads,
		P.desktop,
		P.documents
	]) {
		if (!await exists(root)) continue;
		try {
			const entries = await readdir(root, { withFileTypes: true });
			for (const e of entries) if (e.isFile() && e.name === ".DS_Store") {
				const path = join(root, e.name);
				const size = await getSize(path);
				if (size > 0) items.push({
					path,
					size,
					name: `.DS_Store · ${root.replace(HOME, "~")}`,
					isDirectory: false,
					risk: "safe",
					category: "finder",
					rebuildable: true
				});
			}
		} catch {}
	}
	return items;
}
async function scanInstallers(days) {
	if (!await exists(P.downloads)) return [];
	const cutoff = Date.now() - days * 864e5;
	const exts = /* @__PURE__ */ new Set([
		".dmg",
		".pkg",
		".zip",
		".iso"
	]);
	const out = [];
	try {
		for (const name of await readdir(P.downloads)) {
			const path = join(P.downloads, name);
			const ext = extname(name).toLowerCase();
			if (!exts.has(ext)) continue;
			try {
				const s = await stat(path);
				if (!s.isFile() || s.mtimeMs > cutoff) continue;
				out.push({
					path,
					size: s.size,
					name,
					isDirectory: false,
					risk: "risky",
					category: "installer",
					rebuildable: false,
					note: `超过 ${days} 天的安装包`,
					modifiedAt: s.mtime
				});
			} catch {}
		}
	} catch {}
	return out;
}
/** TidyLeft-inspired leftover detection via Bundle ID heuristics. */
async function scanLeftovers() {
	const installed = await installedBundleIds();
	const out = [];
	if (await exists(P.preferences)) for (const name of await readdir(P.preferences)) {
		if (!name.endsWith(".plist")) continue;
		if (name.startsWith("com.apple.") || name.startsWith(".Global")) continue;
		const id = name.replace(/\.plist$/, "");
		if (!id.includes(".")) continue;
		if (installed.has(id)) continue;
		const path = join(P.preferences, name);
		try {
			const s = await stat(path);
			if (s.size < 64) continue;
			out.push({
				path,
				size: s.size,
				name: `Orphan preference · ${id}`,
				isDirectory: false,
				risk: "risky",
				category: "leftovers",
				rebuildable: false,
				note: "未找到对应已安装 App，请确认后再删"
			});
		} catch {}
	}
	if (await exists(P.savedState)) for (const name of await readdir(P.savedState)) {
		const id = name.replace(/\.savedState$/, "");
		if (installed.has(id) || id.startsWith("com.apple.")) continue;
		const path = join(P.savedState, name);
		const size = await getSize(path);
		if (size <= 0) continue;
		out.push({
			path,
			size,
			name: `Saved state · ${id}`,
			isDirectory: true,
			risk: "risky",
			category: "leftovers",
			rebuildable: false
		});
	}
	return out.sort((a, b) => b.size - a.size).slice(0, 40);
}
async function installedBundleIds() {
	const ids = /* @__PURE__ */ new Set();
	for (const root of [P.applications, P.userApplications]) {
		if (!await exists(root)) continue;
		try {
			for (const name of await readdir(root)) {
				if (!name.endsWith(".app")) continue;
				const plist = join(root, name, "Contents", "Info.plist");
				if (!await exists(plist)) continue;
				try {
					const m = (await readFile(plist, "utf8")).match(/<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/);
					if (m?.[1]) ids.add(m[1]);
				} catch {}
			}
		} catch {}
	}
	return ids;
}
async function scanHomebrew() {
	const out = [];
	for (const prefix of homebrewPrefixes()) join(prefix, "var", "homebrew", "cache");
	const userBrew = join(P.caches, "Homebrew");
	if (await exists(userBrew)) {
		const size = await getSize(userBrew);
		if (size > 0) out.push({
			path: userBrew,
			size,
			name: `Homebrew cache (${homebrewPrefixes().join(" + ") || "detected"})`,
			isDirectory: true,
			risk: "moderate",
			category: "homebrew",
			rebuildable: true,
			note: "正式清理建议配合 brew cleanup；Intel=/usr/local，Apple Silicon=/opt/homebrew"
		});
	}
	return out;
}
async function scanDockerHint() {
	const out = [];
	try {
		const text = execFileSync("docker", [
			"system",
			"df",
			"--format",
			"{{.Type}}	{{.Size}}	{{.Reclaimable}}"
		], {
			encoding: "utf8",
			timeout: 8e3
		});
		out.push({
			path: "(docker system)",
			size: 0,
			name: "Docker reclaimable (preview only)",
			isDirectory: false,
			risk: "risky",
			category: "docker",
			rebuildable: false,
			note: text.trim().slice(0, 500) + " — Volume 永不自动删除"
		});
	} catch {}
	return out;
}
async function scanLargeFiles(minBytes) {
	const out = [];
	for (const root of [
		P.downloads,
		P.desktop,
		P.documents,
		join(HOME, "Movies")
	]) {
		if (!await exists(root)) continue;
		try {
			for (const name of await readdir(root)) {
				const path = join(root, name);
				try {
					const s = await stat(path);
					if (!s.isFile() || s.size < minBytes) continue;
					out.push({
						path,
						size: s.size,
						name,
						isDirectory: false,
						risk: "risky",
						category: "large-files",
						rebuildable: false,
						modifiedAt: s.mtime
					});
				} catch {}
			}
		} catch {}
	}
	return out.sort((a, b) => b.size - a.size).slice(0, 30);
}
async function scanIosBackups() {
	if (!await exists(P.iosBackups)) return [];
	const out = [];
	for (const name of await readdir(P.iosBackups)) {
		const path = join(P.iosBackups, name);
		const size = await getSize(path);
		if (size <= 0) continue;
		out.push({
			path,
			size,
			name: `iOS Backup · ${name.slice(0, 12)}…`,
			isDirectory: true,
			risk: "risky",
			category: "ios-backups",
			rebuildable: false,
			note: "用户数据，必须人工确认"
		});
	}
	return out;
}
async function walkUserFiles(root, maxDepth, depth = 0) {
	if (depth > maxDepth || !await exists(root)) return [];
	const out = [];
	let names = [];
	try {
		names = await readdir(root);
	} catch {
		return [];
	}
	for (const name of names) {
		if (name.startsWith(".")) continue;
		const path = join(root, name);
		try {
			const s = await stat(path);
			if (s.isDirectory()) {
				if (isProjectPath(path)) continue;
				if (depth < maxDepth) out.push(...await walkUserFiles(path, maxDepth, depth + 1));
				continue;
			}
			if (!s.isFile() || isProjectPath(path)) continue;
			const ext = extname(name).toLowerCase();
			const image = IMAGE_EXTS.has(ext);
			if (s.size < (image ? 8192 : 524288)) continue;
			out.push({
				path,
				name,
				size: s.size,
				mtime: s.mtime
			});
		} catch {}
	}
	return out;
}
const execFileAsync = promisify(execFile);
const IMAGE_EXTS = /* @__PURE__ */ new Set([
	".jpg",
	".jpeg",
	".png",
	".gif",
	".webp",
	".heic",
	".heif",
	".tif",
	".tiff",
	".bmp"
]);
const VIDEO_EXTS = /* @__PURE__ */ new Set([
	".mp4",
	".mov",
	".m4v",
	".mkv",
	".avi",
	".webm",
	".wmv",
	".flv",
	".mpg",
	".mpeg",
	".3gp"
]);
const DUP_INDEX = join(HOME, "Library/Application Support/com.shellingfordh.macctl.menubar/dup-index-cli.json");
async function partialHash(path, size) {
	const { createHash } = await import("crypto");
	const { open } = await import("fs/promises");
	const fh = await open(path, "r");
	try {
		const hash = createHash("sha256");
		const head = Buffer.alloc(Math.min(1048576, size));
		await fh.read(head, 0, head.length, 0);
		hash.update(head);
		if (size > 4194304) {
			const mid = Buffer.alloc(Math.min(262144, size));
			await fh.read(mid, 0, mid.length, Math.max(0, Math.floor(size / 2) - 131072));
			hash.update(mid);
		}
		if (size > 2097152) {
			const tailLen = Math.min(1048576, size);
			const tail = Buffer.alloc(tailLen);
			await fh.read(tail, 0, tailLen, size - tailLen);
			hash.update(tail);
		}
		const sizeBuf = Buffer.alloc(8);
		sizeBuf.writeBigUInt64LE(BigInt(size));
		hash.update(sizeBuf);
		return hash.digest("hex");
	} finally {
		await fh.close();
	}
}
function hammingHex(a, b) {
	try {
		let x = BigInt("0x" + a) ^ BigInt("0x" + b);
		let n = 0;
		while (x > 0n) {
			n += Number(x & 1n);
			x >>= 1n;
		}
		return n;
	} catch {
		return 64;
	}
}
function dhashFromGray(buf) {
	if (buf.length < 72) return void 0;
	let hash = 0n;
	let bit = 0n;
	for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
		if (buf[y * 9 + x] > buf[y * 9 + x + 1]) hash |= 1n << bit;
		bit += 1n;
	}
	return hash.toString(16).padStart(16, "0");
}
async function grayThumb(path, seek) {
	const bin = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"].find((p) => existsSync(p));
	if (!bin) return void 0;
	const args = ["-v", "error"];
	if (seek && seek > 0) args.push("-ss", seek.toFixed(2));
	args.push("-i", path, "-frames:v", "1", "-vf", "scale=9:8,format=gray", "-f", "rawvideo", "pipe:1");
	try {
		const { stdout } = await execFileAsync(bin, args, {
			timeout: 8e3,
			maxBuffer: 4096,
			encoding: "buffer"
		});
		return dhashFromGray(Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout));
	} catch {
		return;
	}
}
async function probeVideo(path) {
	const bin = ["/opt/homebrew/bin/ffprobe", "/usr/local/bin/ffprobe"].find((p) => existsSync(p));
	if (!bin) return {};
	try {
		const { stdout } = await execFileAsync(bin, [
			"-v",
			"error",
			"-select_streams",
			"v:0",
			"-show_entries",
			"stream=width,height:format=duration",
			"-of",
			"json",
			path
		], {
			timeout: 8e3,
			maxBuffer: 65536
		});
		const obj = JSON.parse(String(stdout));
		const stream = obj.streams?.[0];
		const duration = obj.format?.duration ? Number(obj.format.duration) : void 0;
		return {
			duration: duration && Number.isFinite(duration) ? duration : void 0,
			width: stream?.width,
			height: stream?.height
		};
	} catch {
		return {};
	}
}
async function loadDupIndex() {
	try {
		return JSON.parse(await readFile(DUP_INDEX, "utf8")).files ?? {};
	} catch {
		return {};
	}
}
async function saveDupIndex(index, live) {
	const files = {};
	for (const [path, rec] of Object.entries(index)) if (live.has(path)) files[path] = rec;
	await mkdir(join(HOME, "Library/Application Support/com.shellingfordh.macctl.menubar"), { recursive: true });
	await writeFile(DUP_INDEX, JSON.stringify({
		v: 1,
		files
	}));
}
async function scanDuplicates() {
	const roots = [
		P.downloads,
		P.desktop,
		P.documents,
		join(HOME, "Movies"),
		join(HOME, "Pictures")
	];
	const files = [];
	for (const root of roots) if (root) files.push(...await walkUserFiles(root, 6));
	const index = await loadDupIndex();
	await mapPool(files, 1, async (f) => {
		const prev = index[f.path];
		if (prev && prev.size === f.size && Math.abs(prev.mtime - f.mtime.getTime() / 1e3) < 1 && prev.hash) return;
		const ext = extname(f.name).toLowerCase();
		const rec = {
			size: f.size,
			mtime: f.mtime.getTime() / 1e3,
			hash: await partialHash(f.path, f.size).catch(() => `unreadable:${f.path}`)
		};
		if (IMAGE_EXTS.has(ext)) rec.dhash = await grayThumb(f.path);
		if (VIDEO_EXTS.has(ext)) {
			const probed = await probeVideo(f.path);
			rec.duration = probed.duration;
			rec.width = probed.width;
			rec.height = probed.height;
			const seek = probed.duration && probed.duration > 1 ? probed.duration * .35 : .1;
			rec.dhash = await grayThumb(f.path, seek);
		}
		index[f.path] = rec;
	});
	await saveDupIndex(index, new Set(files.map((f) => f.path)));
	const parent = /* @__PURE__ */ new Map();
	const find = (x) => {
		let cur = x;
		while (parent.get(cur) && parent.get(cur) !== cur) cur = parent.get(cur);
		return cur;
	};
	const add = (x) => {
		if (!parent.has(x)) parent.set(x, x);
	};
	const union = (a, b) => {
		add(a);
		add(b);
		const ra = find(a), rb = find(b);
		if (ra !== rb) parent.set(rb, ra);
	};
	for (const f of files) add(f.path);
	const byExact = /* @__PURE__ */ new Map();
	for (const f of files) {
		const rec = index[f.path];
		if (!rec?.hash || rec.hash.startsWith("unreadable:")) continue;
		const key = `${f.size}|${rec.hash}`;
		const arr = byExact.get(key) ?? [];
		arr.push(f.path);
		byExact.set(key, arr);
	}
	for (const paths of byExact.values()) {
		if (paths.length < 2) continue;
		for (const p of paths.slice(1)) union(paths[0], p);
	}
	const images = files.filter((f) => IMAGE_EXTS.has(extname(f.name).toLowerCase()));
	const imageBuckets = /* @__PURE__ */ new Map();
	for (const img of images) {
		const hex = index[img.path]?.dhash;
		if (!hex) continue;
		let hash = 0n;
		try {
			hash = BigInt("0x" + hex);
		} catch {
			continue;
		}
		for (let band = 0; band < 9; band++) {
			const mask = band === 8 ? 255n : 127n;
			const key = `${band}:${hash >> BigInt(band * 7) & mask}`;
			const arr = imageBuckets.get(key) ?? [];
			arr.push(img.path);
			imageBuckets.set(key, arr);
		}
	}
	const imageIndex = new Map(images.map((f, i) => [f.path, i]));
	const seenImages = /* @__PURE__ */ new Set();
	for (const paths of imageBuckets.values()) {
		const uniq = [...new Set(paths)];
		for (let i = 0; i < uniq.length; i++) {
			const a = uniq[i];
			const ha = index[a]?.dhash;
			const ia = imageIndex.get(a);
			if (!ha || ia === void 0) continue;
			for (let j = i + 1; j < uniq.length; j++) {
				const b = uniq[j];
				const ib = imageIndex.get(b);
				if (ib === void 0) continue;
				const lo = Math.min(ia, ib), hi = Math.max(ia, ib);
				const pair = lo * 1e6 + hi;
				if (seenImages.has(pair)) continue;
				seenImages.add(pair);
				const hb = index[b]?.dhash;
				if (hb && hammingHex(ha, hb) <= 8) union(a, b);
			}
		}
	}
	const videoBuckets = /* @__PURE__ */ new Map();
	for (const f of files) {
		if (!VIDEO_EXTS.has(extname(f.name).toLowerCase())) continue;
		const rec = index[f.path];
		if (!rec?.duration || rec.duration <= .4) continue;
		const key = `${Math.round(rec.duration)}|${rec.width ?? 0}x${rec.height ?? 0}`;
		const near = `${Math.round(rec.duration) - 1}|${rec.width ?? 0}x${rec.height ?? 0}`;
		for (const bucket of [key, near]) {
			const arr = videoBuckets.get(bucket) ?? [];
			arr.push(f.path);
			videoBuckets.set(bucket, arr);
		}
	}
	const seenVideos = /* @__PURE__ */ new Set();
	const byVideo = new Map(files.map((f) => [f.path, f]));
	for (const paths of videoBuckets.values()) {
		const uniq = [...new Set(paths)];
		for (let i = 0; i < uniq.length; i++) {
			const a = uniq[i];
			const ra = index[a];
			if (!ra?.duration) continue;
			for (let j = i + 1; j < uniq.length; j++) {
				const b = uniq[j];
				const pair = a < b ? `${a}|${b}` : `${b}|${a}`;
				if (!seenVideos.add(pair)) continue;
				const rb = index[b];
				if (!rb?.duration) continue;
				const slack = Math.max(1, .02 * Math.max(ra.duration, rb.duration));
				if (Math.abs(ra.duration - rb.duration) > slack) continue;
				if (ra.width && rb.width && (ra.width !== rb.width || ra.height !== rb.height)) continue;
				if (ra.dhash && rb.dhash) {
					if (hammingHex(ra.dhash, rb.dhash) <= 10) union(a, b);
				} else if (Math.abs(ra.duration - rb.duration) <= .4) {
					const fa = byVideo.get(a), fb = byVideo.get(b);
					const big = Math.max(fa?.size ?? 0, fb?.size ?? 0);
					const small = Math.min(fa?.size ?? 0, fb?.size ?? 0);
					if (big > 0 && small / big >= .92) union(a, b);
				}
			}
		}
	}
	const byPath = new Map(files.map((f) => [f.path, f]));
	const groups = /* @__PURE__ */ new Map();
	for (const f of files) {
		const root = find(f.path);
		const arr = groups.get(root) ?? [];
		arr.push(f.path);
		groups.set(root, arr);
	}
	const out = [];
	const clusters = [...groups.values()].map((paths) => [...new Set(paths)]).filter((paths) => paths.length > 1).sort((a, b) => b.reduce((s, p) => s + (byPath.get(p)?.size ?? 0), 0) - a.reduce((s, p) => s + (byPath.get(p)?.size ?? 0), 0)).slice(0, 120);
	for (const paths of clusters) {
		const members = paths.map((p) => byPath.get(p)).filter(Boolean);
		const maxSize = Math.max(...members.map((m) => m.size));
		const substantial = members.filter((m) => m.size * 2 >= maxSize);
		const keep = [...substantial.length ? substantial : members].sort((a, b) => a.mtime.getTime() - b.mtime.getTime())[0];
		for (const dup of members) {
			if (dup.path === keep.path) continue;
			out.push({
				path: dup.path,
				size: dup.size,
				name: `可能重复 · ${dup.name}`,
				isDirectory: false,
				risk: "risky",
				category: "duplicates",
				rebuildable: false,
				note: `与 ${keep.name} 同组 · 保留 ${keep.name}`,
				modifiedAt: dup.mtime
			});
		}
	}
	return out.sort((a, b) => b.size - a.size);
}
async function scanLaunchOrphans() {
	if (!await exists(P.launchAgents)) return [];
	const out = [];
	for (const name of await readdir(P.launchAgents)) {
		if (!name.endsWith(".plist")) continue;
		const path = join(P.launchAgents, name);
		try {
			const xml = await readFile(path, "utf8");
			const target = (xml.match(/<key>ProgramArguments<\/key>[\s\S]*?<string>([^<]+)<\/string>/) || xml.match(/<key>Program<\/key>\s*<string>([^<]+)<\/string>/))?.[1];
			if (!target) continue;
			if (await exists(target)) continue;
			const s = await stat(path);
			out.push({
				path,
				size: s.size,
				name: `Orphan LaunchAgent · ${name}`,
				isDirectory: false,
				risk: "moderate",
				category: "launch-orphans",
				rebuildable: false,
				note: `指向不存在的程序: ${target}`
			});
		} catch {}
	}
	return out;
}
/** Application Support folders with no matching installed .app — moderate, safe to remove. */
function isForeignOwner(uid) {
	const me = typeof process.getuid === "function" ? process.getuid() : void 0;
	if (me === void 0 || uid === void 0) return false;
	return uid !== me;
}
async function scanAppSupportOrphans() {
	if (!await exists(P.appSupport)) return [];
	const installed = await installedAppNames();
	const out = [];
	try {
		for (const name of await readdir(P.appSupport)) {
			if (name.startsWith(".")) continue;
			if (appSupportFolderHasApp(name, installed)) continue;
			const path = join(P.appSupport, name);
			try {
				const s = await stat(path);
				if (!s.isDirectory()) continue;
				if (isForeignOwner(s.uid)) continue;
			} catch {
				continue;
			}
			const size = await getSize(path);
			if (size < 1048576) continue;
			out.push({
				path,
				size,
				name: `Uninstalled · ${name}`,
				isDirectory: true,
				risk: "moderate",
				category: "app-support-orphans",
				rebuildable: false,
				note: "对应 App 已不在 /Applications"
			});
		}
	} catch {
		return [];
	}
	return out.sort((a, b) => b.size - a.size).slice(0, 40);
}
/** Root/other-uid leftovers under Application Support / Containers (need admin). */
async function scanRootOrphans() {
	const installed = await installedAppNames();
	const bundles = await installedBundleIds();
	const out = [];
	const me = typeof process.getuid === "function" ? process.getuid() : -1;
	const consider = async (path, name, kind) => {
		try {
			const s = await stat(path);
			if (!s.isDirectory()) return;
			if (!isForeignOwner(s.uid)) return;
			const size = await getSize(path);
			if (size < 65536) return;
			out.push({
				path,
				size,
				name: `Root leftover · ${name}`,
				isDirectory: true,
				risk: "moderate",
				category: "root-orphans",
				rebuildable: false,
				note: `${kind}; uid=${s.uid} (you=${me}) — needs administrator`
			});
		} catch {}
	};
	if (await exists(P.appSupport)) try {
		for (const name of await readdir(P.appSupport)) {
			if (name.startsWith(".")) continue;
			if (appSupportFolderHasApp(name, installed)) continue;
			await consider(join(P.appSupport, name), name, "Application Support");
		}
	} catch {}
	if (await exists(P.containers)) try {
		for (const name of await readdir(P.containers)) {
			if (name.startsWith(".") || name.startsWith("com.apple.")) continue;
			if (bundles.has(name)) continue;
			if ([...bundles].some((id) => name === id || name.startsWith(id + "."))) continue;
			await consider(join(P.containers, name), name, "Containers");
		}
	} catch {}
	return out.sort((a, b) => b.size - a.size).slice(0, 40);
}
/** ~/Library/Containers without a matching installed bundle id (skip most com.apple.*). */
async function scanContainerOrphans() {
	if (!await exists(P.containers)) return [];
	const bundles = await installedBundleIds();
	const out = [];
	try {
		for (const name of await readdir(P.containers)) {
			if (name.startsWith(".")) continue;
			if (name.startsWith("com.apple.")) continue;
			if (bundles.has(name)) continue;
			if ([...bundles].some((id) => name === id || name.startsWith(id + "."))) continue;
			const path = join(P.containers, name);
			try {
				const s = await stat(path);
				if (!s.isDirectory()) continue;
				if (typeof s.uid === "number" && s.uid !== process.getuid?.()) continue;
			} catch {
				continue;
			}
			const size = await getSize(path);
			if (size < 5242880) continue;
			out.push({
				path,
				size,
				name: `Orphan container · ${name}`,
				isDirectory: true,
				risk: "moderate",
				category: "container-orphans",
				rebuildable: false,
				note: "无对应已安装 App 的 sandbox"
			});
		}
	} catch {
		return [];
	}
	return out.sort((a, b) => b.size - a.size).slice(0, 40);
}
/** Group Containers without matching installed app (skip group.com.apple.*). */
async function scanGroupContainerOrphans() {
	if (!await exists(P.groupContainers)) return [];
	const bundles = await installedBundleIds();
	const installed = await installedAppNames();
	const out = [];
	try {
		for (const name of await readdir(P.groupContainers)) {
			if (name.startsWith(".")) continue;
			if (name.startsWith("group.com.apple.") || name.startsWith("com.apple.")) continue;
			const tail = name.includes(".") ? name.split(".").slice(-2).join(".") : name;
			if (bundles.has(name) || bundles.has(tail)) continue;
			if ([...bundles].some((id) => name.endsWith(id) || name.includes(id))) continue;
			const lower = name.toLowerCase();
			if ([...installed].some((a) => a.length >= 4 && lower.includes(a))) continue;
			const path = join(P.groupContainers, name);
			try {
				const s = await stat(path);
				if (!s.isDirectory()) continue;
				if (isForeignOwner(s.uid)) continue;
			} catch {
				continue;
			}
			const size = await getSize(path);
			if (size < 5242880) continue;
			out.push({
				path,
				size,
				name: `Orphan group · ${name}`,
				isDirectory: true,
				risk: "moderate",
				category: "group-container-orphans",
				rebuildable: false,
				note: "Group Containers 无对应已安装 App"
			});
		}
	} catch {
		return [];
	}
	return out.sort((a, b) => b.size - a.size).slice(0, 40);
}
/** ~/.cache/* — pip/uv/codex-runtimes/etc. (not Library/Caches). */
async function scanHomeCache() {
	if (!await exists(P.homeCache)) return [];
	const out = [];
	try {
		for (const name of await readdir(P.homeCache)) {
			if (name.startsWith(".")) continue;
			if (HOME_CACHE_ML_SKIP.has(name.toLowerCase())) continue;
			const path = join(P.homeCache, name);
			try {
				const s = await stat(path);
				if (!s.isDirectory() && !s.isFile()) continue;
			} catch {
				continue;
			}
			const size = await getSize(path);
			if (size < 1048576) continue;
			out.push({
				path,
				size,
				name: `~/.cache/${name}`,
				isDirectory: true,
				risk: "moderate",
				category: "home-cache",
				rebuildable: true,
				emptyOnly: false
			});
		}
	} catch {
		return [];
	}
	return out.sort((a, b) => b.size - a.size).slice(0, 30);
}
/** ~/Library/Mail.backup* and similar Mail migration leftovers. */
async function scanMailBackups() {
	if (!await exists(P.library)) return [];
	const out = [];
	try {
		for (const name of await readdir(P.library)) {
			if (!/^Mail\.backup/i.test(name) && name !== "Mail Downloads") continue;
			if (name === "Mail Downloads") continue;
			const path = join(P.library, name);
			const size = await getSize(path);
			if (size < 1048576) continue;
			out.push({
				path,
				size,
				name: `Mail backup · ${name}`,
				isDirectory: true,
				risk: "moderate",
				category: "mail-backups",
				rebuildable: false,
				note: "Mail 迁移/备份残留；确认 Mail 正常后可删"
			});
		}
	} catch {
		return [];
	}
	return out;
}
function summarize(items) {
	const byCat = /* @__PURE__ */ new Map();
	for (const item of items) {
		const cur = byCat.get(item.category) ?? {
			count: 0,
			size: 0
		};
		cur.count += 1;
		cur.size += item.size;
		byCat.set(item.category, cur);
	}
	return [...byCat.entries()].map(([id, v]) => ({
		id,
		name: categoryName(id),
		group: groupName(CATEGORIES[id].group),
		risk: CATEGORIES[id].risk,
		...v
	})).sort((a, b) => b.size - a.size);
}
function roundMetric(n, decimals = 1) {
	if (!Number.isFinite(n)) return 0;
	const f = 10 ** Math.max(0, decimals);
	return Math.round(n * f) / f;
}
function formatSize(bytes, decimals = 1) {
	if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
	const units = [
		"B",
		"KB",
		"MB",
		"GB",
		"TB"
	];
	let n = bytes;
	let i = 0;
	while (n >= 1024 && i < units.length - 1) {
		n /= 1024;
		i++;
	}
	if (i === 0) return `${Math.round(n)} ${units[i]}`;
	return `${roundMetric(n, decimals)} ${units[i]}`;
}
function formatPercent(n, decimals = 1) {
	return `${roundMetric(n, decimals)}%`;
}
// src/commands/shared.ts
function shortPath(p) {
	return p.startsWith(HOME) ? p.replace(HOME, "~") : p;
}
function printScanTable(items, verbose = false) {
	const rows = summarize(items);
	console.log();
	console.log(chalk.bold(t("scan.results")));
	console.log(chalk.dim("─".repeat(64)));
	let total = 0;
	for (const row of rows) {
		total += row.size;
		const icon = row.risk === "safe" ? chalk.green("●") : row.risk === "moderate" ? chalk.yellow("●") : chalk.red("●");
		console.log(`  ${icon} ${row.name.padEnd(16)} ${formatSize(row.size).padStart(10)}  ${chalk.dim(t("scan.itemsGroup", {
			count: row.count,
			group: row.group
		}))}`);
	}
	console.log(chalk.dim("─".repeat(64)));
	console.log(`  ${chalk.bold(formatSize(total).padStart(10))}  ${t("scan.estimate")}`);
	if (verbose) {
		console.log(chalk.cyan(`\n${t("scan.largest")}`));
		for (const item of items.slice(0, 15)) {
			console.log(`  ${formatSize(item.size).padStart(10)}  ${item.name}`);
			console.log(chalk.dim(`             ${shortPath(item.path)}`));
		}
	}
	console.log();
}
// src/commands/scan.ts
async function runScan(opts) {
	const categories = opts.category ? [opts.category] : defaultCategories(!!opts.risky);
	for (const id of categories) if (!(id in CATEGORIES)) {
		console.error(chalk.red(`Unknown category: ${id}`));
		process.exitCode = 1;
		return;
	}
	const platform = getPlatformInfo();
	const interactive = !opts.json && !!process.stdout.isTTY;
	const spinner = interactive ? ora({
		text: t("scan.scanning"),
		discardStdin: false
	}).start() : null;
	if (!opts.json && !interactive) console.error(chalk.dim(t("scan.scanning")));
	let items;
	try {
		items = await scanAll({
			categories,
			includeRisky: opts.risky,
			onProgress: (label) => {
				if (spinner) spinner.text = t("scan.scanningCat", { name: label });
			}
		});
	} finally {
		spinner?.stop();
	}
	if (opts.json) {
		console.log(JSON.stringify({
			platform: {
				arch: platform.arch,
				chip: platform.chip,
				version: platform.version
			},
			totalBytes: items.reduce((s, i) => s + i.size, 0),
			totalItems: items.length,
			categories: summarize(items),
			items: items.map((i) => ({
				...i,
				modifiedAt: i.modifiedAt?.toISOString()
			}))
		}, null, 2));
		return;
	}
	console.log(chalk.dim(t("scan.platform", {
		chip: platform.chipName,
		arch: platform.arch,
		version: platform.version
	})));
	printScanTable(items, opts.verbose);
	if (!opts.risky) console.log(chalk.dim(t("scan.tipRisky")));
	console.log(chalk.dim(t("scan.apfsNote", { size: formatSize(items.reduce((s, i) => s + i.size, 0)) }) + "\n"));
}
function listCategories() {
	console.log();
	console.log(chalk.bold(t("categories.title")));
	console.log(chalk.dim("─".repeat(64)));
	const groups = /* @__PURE__ */ new Map();
	for (const c of Object.values(CATEGORIES)) {
		const g = groupName(c.group);
		const arr = groups.get(g) ?? [];
		arr.push(c.id);
		groups.set(g, arr);
	}
	for (const [group, ids] of groups) {
		console.log(chalk.cyan(`\n${group}`));
		for (const id of ids) {
			const c = CATEGORIES[id];
			const icon = c.risk === "safe" ? chalk.green("●") : c.risk === "moderate" ? chalk.yellow("●") : chalk.red("●");
			console.log(`  ${icon} ${id.padEnd(18)} ${chalk.dim(categoryDesc(id))}`);
		}
	}
	console.log(chalk.dim(`\n${t("categories.legend")}\n`));
}
// src/lib/admin-rm.ts
/**
* Remove paths with macOS administrator privileges (GUI password prompt).
* One osascript auth covers the whole batch — never one prompt per path.
*/
function adminRemovePaths(paths) {
	const results = /* @__PURE__ */ new Map();
	const planned = [];
	for (const path of paths) {
		if (!path || path === "/" || path === "/Users" || path === "/Library" || path.includes("\0")) {
			results.set(path, "invalid path for admin remove");
			continue;
		}
		if (!existsSync(path)) {
			results.set(path, null);
			continue;
		}
		planned.push(path);
	}
	if (planned.length === 0) return results;
	const support = join(homedir(), "Library", "Application Support", "com.shellingfordh.macctl");
	mkdirSync(support, { recursive: true });
	const scriptPath = join(support, "admin-rm-batch.sh");
	const lines = ["#!/bin/bash", "set +e"];
	for (const path of planned) {
		const q = path.replace(/'/g, `'\\''`);
		lines.push(`rm -rf -- '${q}'`);
	}
	lines.push("exit 0");
	writeFileSync(scriptPath, lines.join("\n") + "\n", { encoding: "utf8" });
	chmodSync(scriptPath, 493);
	const script = `do shell script "/bin/bash " & quoted form of "${scriptPath.replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}" with administrator privileges`;
	const r = spawnSync("osascript", ["-e", script], {
		encoding: "utf8",
		timeout: 3e5
	});
	if (r.status !== 0) {
		const msg = (r.stderr || r.stdout || "admin remove failed").trim() || "admin remove failed";
		for (const path of planned) results.set(path, msg);
		return results;
	}
	for (const path of planned) results.set(path, existsSync(path) ? "still exists after admin remove" : null);
	return results;
}
// src/lib/history.ts
const DIR = join(HOME, ".macctl");
const FILE = join(DIR, "history.jsonl");
async function appendHistory(entry) {
	await mkdir(DIR, { recursive: true });
	await appendFile(FILE, JSON.stringify(entry) + "\n", "utf8");
}
async function readHistory(limit = 50) {
	if (!await exists(FILE)) return [];
	return (await readFile(FILE, "utf8")).split("\n").filter(Boolean).map((line) => {
		try {
			return JSON.parse(line);
		} catch {
			return null;
		}
	}).filter((x) => !!x).slice(-limit).reverse();
}
async function clearHistory() {
	await mkdir(DIR, { recursive: true });
	await writeFile(FILE, "", "utf8");
}
function historyPath() {
	return FILE;
}
// src/commands/clean.ts
async function runClean(opts) {
	const dryRun = !!opts.dryRun;
	const scanIds = opts.categories?.length ? opts.categories : opts.category ? [opts.category] : defaultCategories(!!opts.risky);
	const interactive = !opts.json && !!process.stdout.isTTY;
	const spinner = interactive ? ora({
		text: t("scan.scanning"),
		discardStdin: false
	}).start() : null;
	if (!opts.json && !interactive) console.error(chalk.dim(t("scan.scanning")));
	let items;
	try {
		items = await scanAll({
			categories: scanIds,
			includeRisky: opts.risky,
			onProgress: (label) => {
				if (spinner) spinner.text = t("scan.scanningCat", { name: label });
			}
		});
	} finally {
		spinner?.stop();
	}
	const actionable = items.filter((i) => {
		if (i.risk === "risky" && !opts.risky && !opts.category && !opts.categories?.length) return false;
		if (i.path === "(docker system)") return false;
		return true;
	});
	if (opts.json) {
		console.log(JSON.stringify({
			dryRun,
			totalBytes: actionable.reduce((s, i) => s + i.size, 0),
			items: actionable,
			categories: summarize(actionable)
		}, null, 2));
		return;
	}
	const platform = getPlatformInfo();
	console.log(chalk.dim(t("scan.platform", {
		chip: platform.chipName,
		arch: platform.arch,
		version: platform.version
	})));
	printScanTable(actionable, true);
	if (actionable.length === 0) {
		console.log(chalk.green(t("clean.nothing")));
		return;
	}
	const byCat = /* @__PURE__ */ new Map();
	for (const item of actionable) {
		const arr = byCat.get(item.category) ?? [];
		arr.push(item);
		byCat.set(item.category, arr);
	}
	let selectedVals;
	if (opts.all || !!opts.category || !!opts.categories?.length) {
		selectedVals = [];
		for (const [id, catItems] of byCat) if (id === "ml-models") for (const i of catItems) selectedVals.push(`item:${i.path}`);
		else selectedVals.push(id);
	} else if (!interactive) {
		console.log(chalk.yellow(t("clean.noneSelected")));
		console.log(chalk.dim("Use -a -y for non-interactive clean.\n"));
		return;
	} else {
		console.log(chalk.bold(t("clean.selectTitle")));
		const rows = [];
		for (const [id, catItems] of byCat) {
			if (id === "ml-models") {
				for (const i of catItems) {
					const label = i.name.length > 36 ? `${i.name.slice(0, 34)}…` : i.name;
					rows.push({
						name: `${chalk.red("●")} ${label.padEnd(36)} ${chalk.yellow(formatSize(i.size).padStart(10))}`,
						value: `item:${i.path}`,
						checked: false
					});
				}
				continue;
			}
			const size = catItems.reduce((s, i) => s + i.size, 0);
			const risk = catItems[0]?.risk ?? "moderate";
			const icon = risk === "safe" ? chalk.green("●") : risk === "moderate" ? chalk.yellow("●") : chalk.red("●");
			rows.push({
				name: `${icon} ${categoryName(id).padEnd(18)} ${chalk.yellow(formatSize(size).padStart(10))} ${chalk.dim(t("clean.itemMeta", { count: catItems.length }))}`,
				value: id,
				checked: isCleanDefaultSelected(id, risk)
			});
		}
		selectedVals = await checkbox({
			message: t("clean.selectMessage"),
			choices: rows,
			pageSize: Math.min(20, rows.length + 2)
		});
	}
	if (selectedVals.length === 0) {
		console.log(chalk.yellow(t("clean.noneSelected")));
		return;
	}
	const itemPaths = new Set(selectedVals.filter((v) => v.startsWith("item:")).map((v) => v.slice(5)));
	const selectedCats = new Set(selectedVals.filter((v) => !v.startsWith("item:")));
	const selected = actionable.filter((i) => selectedCats.has(i.category) || itemPaths.has(i.path));
	const selectedIds = [...new Set(selected.map((i) => i.category))];
	const totalBytes = selected.reduce((s, i) => s + i.size, 0);
	if (dryRun) {
		console.log(chalk.yellow(t("clean.dryRun")));
		await appendHistory({
			at: (/* @__PURE__ */ new Date()).toISOString(),
			action: "clean",
			dryRun: true,
			categories: selectedIds,
			freedBytes: totalBytes,
			items: selected.length,
			arch: platform.arch,
			chip: platform.chip
		});
		return;
	}
	if (!opts.yes) {
		if (!interactive) {
			console.log(chalk.yellow(t("clean.cancelled")));
			return;
		}
		if (!await confirm({
			message: t("clean.confirm", {
				count: selected.length,
				size: formatSize(totalBytes)
			}),
			default: true
		})) {
			console.log(chalk.yellow(t("clean.cancelled")));
			return;
		}
	}
	const delSpinner = interactive ? ora({
		text: t("clean.deleting"),
		discardStdin: false
	}).start() : null;
	let freed = 0;
	let okCount = 0;
	const errors = [];
	const rootItems = selected.filter((i) => i.category === "root-orphans");
	const otherItems = selected.filter((i) => i.category !== "root-orphans");
	if (rootItems.length) {
		if (delSpinner) delSpinner.text = t("clean.deleting");
		const adminResults = adminRemovePaths(rootItems.map((i) => i.path));
		for (const item of rootItems) {
			const err = adminResults.get(item.path) ?? null;
			if (err) errors.push(`${shortPath(item.path)}: ${err}`);
			else {
				freed += item.size;
				okCount += 1;
			}
		}
	}
	for (const item of otherItems) {
		if (delSpinner) delSpinner.text = t("clean.deletingPath", { path: shortPath(item.path) });
		let err;
		if (item.path.startsWith("ollama:")) err = await removeOllamaModel(item.path.slice(7));
		else if (item.path === "action:purgeable") {
			const { execFile } = await import("child_process");
			const { promisify } = await import("util");
			const execFileAsync = promisify(execFile);
			try {
				await execFileAsync("/usr/bin/tmutil", [
					"thinlocalsnapshots",
					"/",
					"10000000000",
					"4"
				]);
				err = null;
			} catch (e) {
				err = e instanceof Error ? e.message : String(e);
			}
		} else err = await removePath(item.path, { emptyOnly: item.emptyOnly });
		if (err) errors.push(`${shortPath(item.path)}: ${err}`);
		else {
			freed += item.size;
			okCount += 1;
		}
	}
	delSpinner?.stop();
	console.log(chalk.green(`\n${t("clean.done", {
		count: okCount,
		size: formatSize(freed)
	})}`));
	if (errors.length) {
		console.log(chalk.red(t("clean.failed", { count: errors.length })));
		for (const e of errors.slice(0, 10)) console.log(chalk.dim(`  ${e}`));
	}
	console.log();
	await appendHistory({
		at: (/* @__PURE__ */ new Date()).toISOString(),
		action: "clean",
		dryRun: false,
		categories: selectedIds,
		freedBytes: freed,
		items: okCount,
		arch: platform.arch,
		chip: platform.chip
	});
}
// src/commands/analyze.ts
function run$1(cmd, args) {
	return new Promise((resolve, reject) => {
		const p = spawn(cmd, args, {
			timeout: 2e4,
			stdio: [
				"ignore",
				"pipe",
				"pipe"
			]
		});
		let out = "";
		let err = "";
		p.stdout.on("data", (d) => {
			out += d;
		});
		p.stderr.on("data", (d) => {
			err += d;
		});
		p.on("close", (code) => code === 0 ? resolve(out.trim()) : reject(new Error(err || `exit ${code}`)));
		p.on("error", reject);
	});
}
const HOTSPOTS = [
	{
		name: "User Caches",
		path: P.caches
	},
	{
		name: "User Logs",
		path: P.logs
	},
	{
		name: "Trash",
		path: P.trash
	},
	{
		name: "Downloads",
		path: P.downloads
	},
	{
		name: "Application Support",
		path: P.appSupport
	},
	{
		name: "Xcode DerivedData",
		path: P.xcodeDerived
	},
	{
		name: "Xcode Archives",
		path: P.xcodeArchives
	},
	{
		name: "CoreSimulator",
		path: join(HOME, "Library", "Developer", "CoreSimulator")
	},
	{
		name: "iOS Backups",
		path: P.iosBackups
	},
	{
		name: "npm cache",
		path: P.npm
	},
	{
		name: "pnpm store",
		path: P.pnpm
	},
	{
		name: "Homebrew cache",
		path: join(P.caches, "Homebrew")
	},
	{
		name: "JetBrains caches",
		path: P.jetbrainsCaches
	}
];
async function runAnalyze(opts = {}) {
	const platform = getPlatformInfo();
	let df = "";
	try {
		df = await run$1("/bin/df", ["-h", "/"]);
	} catch (e) {
		df = String(e);
	}
	const rows = [];
	for (const spot of HOTSPOTS) {
		if (!await exists(spot.path)) continue;
		const size = await getSize(spot.path);
		if (size > 0) rows.push({
			...spot,
			size
		});
	}
	rows.sort((a, b) => b.size - a.size);
	const payload = {
		platform: {
			chip: platform.chip,
			chipName: platform.chipName,
			arch: platform.arch,
			version: platform.version,
			build: platform.build,
			memoryTotalGb: platform.memoryTotalGb,
			memoryFreeGb: platform.memoryFreeGb,
			homebrewPrefixes: homebrewPrefixes(),
			notes: archNotes(platform)
		},
		volume: df,
		hotspots: rows.map((r) => ({
			...r,
			sizeHuman: formatSize(r.size)
		})),
		totalHotspotBytes: rows.reduce((s, r) => s + r.size, 0)
	};
	if (opts.json) {
		console.log(JSON.stringify(payload, null, 2));
		return;
	}
	console.log();
	console.log(chalk.bold("macctl analyze"));
	console.log(chalk.dim("─".repeat(64)));
	console.log(chalk.cyan("平台"));
	console.log(`  芯片: ${platform.chipName}`);
	console.log(`  架构: ${platform.arch} (${platform.chip})`);
	console.log(`  系统: macOS ${platform.version} (${platform.build})`);
	console.log(`  内存: ${platform.memoryFreeGb} / ${platform.memoryTotalGb} GB 可用`);
	console.log(`  Homebrew: ${homebrewPrefixes().join(", ") || "未检测到"}`);
	for (const n of archNotes(platform)) console.log(chalk.dim(`  · ${n}`));
	console.log(chalk.cyan("\n磁盘"));
	console.log(df);
	console.log(chalk.cyan("\n热点目录"));
	for (const r of rows.slice(0, 15)) {
		console.log(`  ${formatSize(r.size).padStart(10)}  ${r.name}`);
		console.log(chalk.dim(`             ${r.path.replace(HOME, "~")}`));
	}
	console.log(chalk.dim("─".repeat(64)));
	console.log(`  ${chalk.bold(formatSize(payload.totalHotspotBytes).padStart(10))}  已跟踪热点合计`);
	console.log(chalk.dim("\n说明: 以上为逻辑大小估算；APFS 克隆/稀疏文件会导致“可释放”小于显示值。\n"));
}
// src/lib/appsupport-block.ts
const CONFIG_DIR = join(HOME, ".config", "macctl");
const APPSUPPORT_BLOCK_FILE = join(CONFIG_DIR, "appsupport-block.txt");
const APP_SUPPORT = join(HOME, "Library", "Application Support");
/** Never pin these even if oversized (browsers / IDEs / Apple / macctl). */
const PROTECTED_EXACT = new Set([
	"Google",
	"Chromium",
	"BraveSoftware",
	"Arc",
	"Microsoft Edge",
	"Cursor",
	"Code",
	"Code - Insiders",
	"Antigravity IDE",
	"AddressBook",
	"iCloud",
	"Knowledge",
	"CallHistoryDB",
	"Firefox",
	"Safari",
	"com.apple.ProtectedCloudStorage",
	"com.apple.wallpaper",
	"com.apple.siri.inference",
	"com.apple.iTunesCloud",
	"com.apple.ap.promotedcontentd",
	"com.apple.sbd"
].map((s) => s.toLowerCase()));
function isProtected(name) {
	const n = name.toLowerCase();
	if (PROTECTED_EXACT.has(n)) return true;
	if (n.startsWith("com.apple.")) return true;
	if (n.startsWith("com.shellingfordh.")) return true;
	if (n.startsWith("claude")) return true;
	if (n.includes("chrome")) return true;
	if (n === "google" || n.startsWith("google ")) return true;
	return false;
}
function formatMB(bytes) {
	return `${Math.round(bytes / 1048576)}MB`;
}
/** Approximate folder size via `du -sk` (fast enough for top-level scan). */
function folderBytes(path) {
	const r = spawnSync("/usr/bin/du", ["-sk", path], { encoding: "utf8" });
	if (r.status !== 0) return 0;
	const kb = parseInt((r.stdout || "").trim().split(/\s+/)[0] || "0", 10);
	return Number.isFinite(kb) ? kb * 1024 : 0;
}
/** Scan Application Support top-level dirs ≥ threshold. */
async function scanHeavyAppSupport() {
	if (!existsSync(APP_SUPPORT)) return [];
	const names = await readdir(APP_SUPPORT);
	const out = [];
	for (const name of names) {
		if (name.startsWith(".")) continue;
		const path = join(APP_SUPPORT, name);
		try {
			if (!(await stat(path)).isDirectory()) continue;
		} catch {
			continue;
		}
		const bytes = folderBytes(path);
		if (bytes < 209715200) continue;
		out.push({
			name,
			bytes,
			protected: isProtected(name)
		});
	}
	out.sort((a, b) => b.bytes - a.bytes);
	return out;
}
/**
* Re-scan oversized folders and rewrite appsupport-block.txt.
* Active (uncommented) lines = eligible to pin; protected appear as `# skip (protected):`.
* Preserves user-added active names that still exist on disk even if under threshold.
*/
async function refreshAppSupportBlockConfig() {
	await mkdir(CONFIG_DIR, { recursive: true });
	const scanned = await scanHeavyAppSupport();
	const previousActive = await loadAppSupportBlockList({ refresh: false });
	const activeSet = /* @__PURE__ */ new Set();
	for (const s of scanned) if (!s.protected) activeSet.add(s.name);
	for (const name of previousActive) {
		if (isProtected(name)) continue;
		const path = join(APP_SUPPORT, name);
		if (existsSync(path)) activeSet.add(name);
	}
	const active = [...activeSet].sort((a, b) => a.localeCompare(b));
	const protectedRows = scanned.filter((s) => s.protected);
	const sizeByName = new Map(scanned.map((s) => [s.name, s.bytes]));
	const lines = [
		"# macctl App Support pin list — auto-refreshed from oversized folders (≥200MB).",
		`# Updated: ${(/* @__PURE__ */ new Date()).toISOString()}`,
		"# Active lines (no #) are emptied + uchg-locked on pin.",
		"# Protected oversized folders are listed below as comments and are never pinned.",
		""
	];
	if (active.length === 0) lines.push("# (no eligible heavy folders to pin)");
	else {
		lines.push("# --- pin targets ---");
		for (const name of active) {
			const b = sizeByName.get(name);
			lines.push(b != null ? `${name}  # ${formatMB(b)}` : name);
		}
	}
	lines.push("");
	if (protectedRows.length) {
		lines.push("# --- skip (protected) ---");
		for (const s of protectedRows) lines.push(`# skip (protected): ${s.name} · ${formatMB(s.bytes)}`);
	}
	lines.push("");
	await writeFile(APPSUPPORT_BLOCK_FILE, lines.join("\n"), "utf8");
	return {
		active,
		protected: protectedRows,
		file: APPSUPPORT_BLOCK_FILE
	};
}
/** Active pin names from config (non-comment lines). */
async function loadAppSupportBlockList(opts) {
	if (opts?.refresh) return (await refreshAppSupportBlockConfig()).active;
	if (!existsSync(APPSUPPORT_BLOCK_FILE)) return (await refreshAppSupportBlockConfig()).active;
	const set = /* @__PURE__ */ new Set();
	try {
		const text = await readFile(APPSUPPORT_BLOCK_FILE, "utf8");
		for (const line of text.split("\n")) {
			let name = line.trim();
			if (!name || name.startsWith("#")) continue;
			const hash = name.indexOf("#");
			if (hash >= 0) name = name.slice(0, hash).trim();
			if (!name || name.includes("/") || name.includes("..") || name.startsWith(".")) continue;
			if (isProtected(name)) continue;
			set.add(name);
		}
	} catch {}
	return [...set].sort((a, b) => a.localeCompare(b));
}
function chflags(path, flag) {
	const r = spawnSync("/usr/bin/chflags", [flag, path], { encoding: "utf8" });
	return {
		ok: r.status === 0,
		out: (r.stderr || r.stdout || "").trim()
	};
}
/** Refresh config then pin active names. */
async function pinAppSupportBlocks(names) {
	const list = names?.length ? names.filter((n) => !isProtected(n)) : (await refreshAppSupportBlockConfig()).active;
	if (list.length === 0) return [{
		name: "(none)",
		ok: false,
		detail: `no eligible heavy folders (≥200MB outside protected list) — see ${APPSUPPORT_BLOCK_FILE}`
	}];
	const out = [];
	for (const name of list) {
		if (name.includes("/") || name.includes("..") || name.startsWith(".")) {
			out.push({
				name,
				ok: false,
				detail: "invalid name"
			});
			continue;
		}
		const path = join(APP_SUPPORT, name);
		try {
			if (existsSync(path)) {
				chflags(path, "nouchg");
				await rm(path, {
					recursive: true,
					force: true
				});
			}
			await mkdir(path, { recursive: true });
			const lock = chflags(path, "uchg");
			out.push({
				name,
				ok: lock.ok,
				detail: lock.ok ? `pinned empty + uchg → ${path}` : `mkdir ok, uchg failed: ${lock.out}`
			});
		} catch (e) {
			out.push({
				name,
				ok: false,
				detail: e instanceof Error ? e.message : String(e)
			});
		}
	}
	return out;
}
async function unpinAppSupportBlocks(names) {
	const list = names?.length ? names : await loadAppSupportBlockList({ refresh: false });
	if (list.length === 0) {
		const refreshed = await refreshAppSupportBlockConfig();
		if (refreshed.active.length === 0) return [{
			name: "(none)",
			ok: false,
			detail: `no active pin targets — see ${APPSUPPORT_BLOCK_FILE}`
		}];
		return unpinAppSupportBlocks(refreshed.active);
	}
	const out = [];
	for (const name of list) {
		const path = join(APP_SUPPORT, name);
		if (!existsSync(path)) {
			out.push({
				name,
				ok: true,
				detail: "absent"
			});
			continue;
		}
		const r = chflags(path, "nouchg");
		out.push({
			name,
			ok: r.ok,
			detail: r.ok ? `uchg cleared → ${path}` : r.out || "chflags failed"
		});
	}
	return out;
}
// src/commands/system.ts
function run(cmd, args, sudo = false) {
	return new Promise((resolve) => {
		const bin = sudo ? "/usr/bin/sudo" : cmd;
		const argv = sudo ? [cmd, ...args] : args;
		const p = spawn(bin, argv, {
			timeout: 6e4,
			stdio: [
				"ignore",
				"pipe",
				"pipe"
			]
		});
		let out = "";
		p.stdout.on("data", (d) => {
			out += d;
		});
		p.stderr.on("data", (d) => {
			out += d;
		});
		p.on("close", (code) => resolve({
			ok: code === 0,
			out: out.trim()
		}));
		p.on("error", (e) => resolve({
			ok: false,
			out: e.message
		}));
	});
}
async function runSystem(opts) {
	const tasks = [];
	if (opts.dns) tasks.push({
		name: "Flush DNS",
		run: async () => {
			const a = await run("/usr/bin/dscacheutil", ["-flushcache"], true);
			const b = await run("/usr/bin/killall", ["-HUP", "mDNSResponder"], true);
			return {
				ok: a.ok || b.ok,
				out: [a.out, b.out].filter(Boolean).join("\n") || "DNS cache flush requested"
			};
		}
	});
	if (opts.purgeable) tasks.push({
		name: "Free purgeable space",
		run: async () => run("/usr/bin/tmutil", [
			"thinlocalsnapshots",
			"/",
			"10000000000",
			"4"
		], true)
	});
	if (opts.memory) tasks.push({
		name: "Purge inactive memory",
		run: async () => run("/usr/sbin/purge", [], true)
	});
	if (opts.quicklook) tasks.push({
		name: "Reset Quick Look",
		run: async () => run("/usr/bin/qlmanage", ["-r", "cache"])
	});
	if (opts.spotlight) tasks.push({
		name: "Rebuild Spotlight index",
		run: async () => {
			await run("/usr/bin/mdutil", ["-E", "/"], true);
			return {
				ok: true,
				out: "Spotlight reindex requested for /"
			};
		}
	});
	if (opts.loginCache) tasks.push({
		name: "Clear login items cache",
		run: async () => {
			const home = process.env.HOME || "";
			const targets = [`${home}/Library/Preferences/com.apple.loginitems.plist`];
			const { rm } = await import("fs/promises");
			const { readdir } = await import("fs/promises");
			const { join } = await import("path");
			let n = 0;
			for (const p of targets) try {
				await rm(p, { force: true });
				n += 1;
			} catch {}
			try {
				const byHost = join(home, "Library", "Preferences", "ByHost");
				for (const name of await readdir(byHost)) {
					if (!name.startsWith("com.apple.loginitems.")) continue;
					try {
						await rm(join(byHost, name), { force: true });
						n += 1;
					} catch {}
				}
			} catch {}
			return {
				ok: true,
				out: `removed ${n} login-items cache file(s)`
			};
		}
	});
	if (opts.blockAppsupport) tasks.push({
		name: "Block App Support refill (empty + uchg)",
		run: async () => {
			const rows = await pinAppSupportBlocks();
			return {
				ok: rows.every((r) => r.ok),
				out: rows.map((r) => `${r.ok ? "✓" : "✗"} ${r.name}: ${r.detail}`).join("\n")
			};
		}
	});
	if (opts.unblockAppsupport) tasks.push({
		name: "Unblock App Support (clear uchg)",
		run: async () => {
			const rows = await unpinAppSupportBlocks();
			return {
				ok: rows.every((r) => r.ok),
				out: rows.map((r) => `${r.ok ? "✓" : "✗"} ${r.name}: ${r.detail}`).join("\n")
			};
		}
	});
	if (!tasks.length) {
		console.log(chalk.yellow("\nNo tasks. Use: --dns --purgeable --memory --quicklook --spotlight --login-cache --block-appsupport --unblock-appsupport\n"));
		return;
	}
	console.log();
	console.log(chalk.bold("系统维护"));
	console.log(chalk.dim("─".repeat(48)));
	for (const t of tasks) {
		if (opts.dryRun) {
			console.log(chalk.yellow(`○ ${t.name} (dry-run)`));
			continue;
		}
		const r = await t.run();
		console.log(r.ok ? chalk.green(`✓ ${t.name}`) : chalk.red(`✗ ${t.name}`));
		if (r.out) console.log(chalk.dim(`  ${r.out.split("\n")[0]}`));
	}
	console.log();
	await appendHistory({
		at: (/* @__PURE__ */ new Date()).toISOString(),
		action: "system",
		dryRun: !!opts.dryRun,
		note: tasks.map((t) => t.name).join(", "),
		arch: getPlatformInfo().arch,
		chip: getPlatformInfo().chip
	});
}
// src/lib/metrics.ts
/**
* Memory / CPU / GPU / disk / thermal — Stats-inspired (MIT), independent
* implementation via public tools. No root / no private SMC.
*/
function sh(cmd, args, timeout = 5e3) {
	try {
		return execFileSync(cmd, args, {
			encoding: "utf8",
			timeout,
			maxBuffer: 4194304
		}).trim();
	} catch {
		return "";
	}
}
function parseVmStat() {
	const text = sh("/usr/bin/vm_stat", []);
	const pageSize = Number(text.match(/page size of (\d+)/)?.[1] ?? 4096);
	const num = (label) => {
		const m = text.match(new RegExp(`${label}:\\s+(\\d+)`, "i"));
		return m ? Number(m[1]) : 0;
	};
	return {
		pageSize,
		free: num("Pages free"),
		active: num("Pages active"),
		inactive: num("Pages inactive"),
		speculative: num("Pages speculative"),
		wired: num("Pages wired down"),
		purgeable: num("Pages purgeable"),
		compressor: num("Pages occupied by compressor")
	};
}
function pressureFromRaw(raw) {
	if (raw === 0) return "normal";
	if (raw === 1) return "warning";
	if (raw === 2) return "urgent";
	if (raw >= 4) return "critical";
	return "unknown";
}
function parseSwap() {
	const text = sh("/usr/sbin/sysctl", ["-n", "vm.swapusage"]);
	const toBytes = (s) => {
		if (!s) return 0;
		const m = s.match(/([\d.]+)([KMGT])?/i);
		if (!m) return 0;
		const n = Number(m[1]);
		const u = (m[2] || "B").toUpperCase();
		return Math.round(n * (u === "G" ? 1024 ** 3 : u === "M" ? 1024 ** 2 : u === "K" ? 1024 : 1));
	};
	return {
		total: toBytes(text.match(/total\s*=\s*([\d.]+[KMGT]?)/i)?.[1]),
		used: toBytes(text.match(/used\s*=\s*([\d.]+[KMGT]?)/i)?.[1])
	};
}
function getMemoryMetrics() {
	const vm = parseVmStat();
	const totalBytes = totalmem();
	const appBytes = vm.active * vm.pageSize;
	const wiredBytes = vm.wired * vm.pageSize;
	const compressedBytes = vm.compressor * vm.pageSize;
	const usedBytes = Math.min(totalBytes, appBytes + wiredBytes + compressedBytes);
	const freeBytes = Math.max(0, freemem());
	const pressureRaw = Number(sh("/usr/sbin/sysctl", ["-n", "kern.memorystatus_vm_pressure_level"]) || "0");
	const swap = parseSwap();
	return {
		totalBytes,
		usedBytes,
		freeBytes,
		appBytes,
		wiredBytes,
		compressedBytes,
		usedPercent: totalBytes > 0 ? roundMetric(usedBytes / totalBytes * 100) : 0,
		pressure: pressureFromRaw(Number.isFinite(pressureRaw) ? pressureRaw : 0),
		pressureRaw: Number.isFinite(pressureRaw) ? pressureRaw : -1,
		swapTotalBytes: swap.total,
		swapUsedBytes: swap.used
	};
}
/**
* CPU %. Fast path: sum of `ps %cpu` / ncpu (menu-friendly).
* Accurate path (`accurate=true`): `top -l 2` (~1s).
*/
function getCpuMetrics(accurate = false) {
	if (accurate) {
		const last = [...sh("/usr/bin/top", [
			"-l",
			"2",
			"-n",
			"0",
			"-s",
			"0"
		], 8e3).matchAll(/CPU usage:\s*([\d.]+)%\s*user,\s*([\d.]+)%\s*sys,\s*([\d.]+)%\s*idle/gi)].at(-1);
		if (last) {
			const user = roundMetric(Number(last[1]));
			const sys = roundMetric(Number(last[2]));
			const idle = roundMetric(Number(last[3]));
			return {
				userPercent: user,
				sysPercent: sys,
				idlePercent: idle,
				usedPercent: roundMetric(Math.max(0, 100 - idle))
			};
		}
	}
	const ncpu = Math.max(1, Number(sh("/usr/sbin/sysctl", ["-n", "hw.logicalcpu"]) || "1"));
	const ps = sh("/bin/ps", [
		"-A",
		"-o",
		"%cpu="
	]);
	let sum = 0;
	for (const line of ps.split("\n")) {
		const v = Number(line.trim());
		if (Number.isFinite(v)) sum += v;
	}
	const used = roundMetric(Math.min(100, sum / ncpu));
	return {
		usedPercent: used,
		userPercent: used,
		sysPercent: 0,
		idlePercent: roundMetric(Math.max(0, 100 - used))
	};
}
/** GPU util from IOAccelerator PerformanceStatistics when present. */
function getGpuMetrics() {
	const text = sh("/usr/sbin/ioreg", [
		"-r",
		"-d",
		"1",
		"-w",
		"0",
		"-c",
		"IOAccelerator"
	]);
	const device = text.match(/"Device Utilization %"\s*=\s*([\d.]+)/);
	const renderer = text.match(/"Renderer Utilization %"\s*=\s*([\d.]+)/);
	const tiler = text.match(/"Tiler Utilization %"\s*=\s*([\d.]+)/);
	const parse = (m) => m ? roundMetric(Number(m[1])) : null;
	return {
		usedPercent: parse(device),
		rendererPercent: parse(renderer),
		tilerPercent: parse(tiler)
	};
}
function getDiskMetrics(path = "/") {
	const lines = sh("/bin/df", ["-k", path]).split("\n").filter(Boolean);
	const parts = (lines[lines.length - 1] ?? "").split(/\s+/);
	const totalK = Number(parts[1]) || 0;
	const usedK = Number(parts[2]) || 0;
	const availK = Number(parts[3]) || 0;
	const totalBytes = totalK * 1024;
	const usedBytes = usedK * 1024;
	return {
		totalBytes,
		usedBytes,
		freeBytes: availK * 1024,
		usedPercent: totalBytes > 0 ? roundMetric(usedBytes / totalBytes * 100) : 0
	};
}
function getThermalMetrics() {
	const notes = [];
	const therm = sh("/usr/bin/pmset", ["-g", "therm"]);
	for (const line of therm.split("\n")) {
		const t = line.trim();
		if (!t || /No .+ has been recorded/i.test(t)) continue;
		notes.push(t.replace(/^Note:\s*/i, ""));
	}
	let batteryCelsius = null;
	const m = sh("/usr/sbin/ioreg", [
		"-r",
		"-c",
		"AppleSmartBattery",
		"-l"
	]).match(/"Temperature"\s*=\s*(\d+)/);
	if (m) batteryCelsius = roundMetric(Number(m[1]) / 100);
	const parts = [];
	if (batteryCelsius != null) parts.push(`Battery ${batteryCelsius}°C`);
	if (notes.length) parts.push(notes[0]);
	if (!parts.length) parts.push("Nominal");
	return {
		batteryCelsius,
		thermalNotes: notes,
		summary: parts.join(" · ")
	};
}
function getSystemMetrics(opts = {}) {
	const la = loadavg();
	return {
		memory: getMemoryMetrics(),
		cpu: getCpuMetrics(!!opts.accurateCpu),
		gpu: getGpuMetrics(),
		disk: getDiskMetrics("/"),
		thermal: getThermalMetrics(),
		loadAvg: [
			roundMetric(la[0]),
			roundMetric(la[1]),
			roundMetric(la[2])
		],
		uptimeSeconds: Math.floor(uptime())
	};
}
/** Compact labels for menu / JSON consumers. */
function metricsSummaryLabels(m) {
	return {
		diskFree: formatSize(m.disk.freeBytes),
		diskUsedPercent: m.disk.usedPercent,
		cpuPercent: m.cpu.usedPercent,
		gpuPercent: m.gpu.usedPercent,
		ramPercent: m.memory.usedPercent,
		ramUsed: formatSize(m.memory.usedBytes),
		ramTotal: formatSize(m.memory.totalBytes)
	};
}
// src/commands/monitor.ts
function topBy(sortKey, n = 10) {
	try {
		return execFileSync("/bin/ps", [`${sortKey === "%mem" ? "-m" : "-r"}cwwwxo`, "pid,%cpu,rss,comm"], { encoding: "utf8" }).trim().split("\n").slice(0, n + 1).join("\n");
	} catch {
		return "";
	}
}
function pressureLabel(p, zh) {
	const map = {
		normal: ["Normal", "正常"],
		warning: ["Warning", "警告"],
		urgent: ["Urgent", "紧迫"],
		critical: ["Critical", "严重"],
		unknown: ["Unknown", "未知"]
	};
	const pair = map[p] ?? map.unknown;
	return zh ? pair[1] : pair[0];
}
function runMonitor(opts = {}) {
	const p = getPlatformInfo();
	const metrics = getSystemMetrics({ accurateCpu: !!opts.accurate });
	const labels = metricsSummaryLabels(metrics);
	let load = "";
	try {
		load = execFileSync("/usr/bin/uptime", { encoding: "utf8" }).trim();
	} catch {}
	const topCpu = topBy("%cpu");
	const topMem = topBy("%mem");
	let df = "";
	try {
		df = execFileSync("/bin/df", ["-h", "/"], { encoding: "utf8" }).trim();
	} catch {}
	const payload = {
		platform: p,
		load,
		disk: df,
		topCpu,
		topMem,
		metrics,
		summary: labels,
		memory: {
			total: formatSize(metrics.memory.totalBytes),
			used: formatSize(metrics.memory.usedBytes),
			freeApprox: formatSize(metrics.memory.freeBytes),
			usedPercent: metrics.memory.usedPercent,
			pressure: metrics.memory.pressure,
			swapUsed: formatSize(metrics.memory.swapUsedBytes),
			swapTotal: formatSize(metrics.memory.swapTotalBytes)
		},
		cpu: metrics.cpu,
		gpu: metrics.gpu,
		volume: {
			free: formatSize(metrics.disk.freeBytes),
			total: formatSize(metrics.disk.totalBytes),
			usedPercent: metrics.disk.usedPercent
		},
		thermal: metrics.thermal,
		loadAvg: metrics.loadAvg
	};
	if (opts.json) {
		console.log(JSON.stringify(payload, null, 2));
		return;
	}
	const zh = detectLocale() === "zh";
	console.log();
	console.log(chalk.bold("macctl status"));
	console.log(chalk.dim("─".repeat(48)));
	console.log(`${p.chipName} · ${p.arch} · macOS ${p.version}`);
	if (load) console.log(load);
	console.log(chalk.cyan(zh ? "\n概览" : "\nOverview"));
	console.log(`  Disk  ${labels.diskFree} free  (${formatPercent(labels.diskUsedPercent)} used)`);
	console.log(`  CPU   ${formatPercent(labels.cpuPercent)}`);
	console.log(`  GPU   ${labels.gpuPercent == null ? "n/a" : formatPercent(labels.gpuPercent)}`);
	console.log(`  RAM   ${formatPercent(labels.ramPercent)}  ${labels.ramUsed} / ${labels.ramTotal}`);
	console.log(chalk.cyan(zh ? "\n内存细节" : "\nMemory detail"));
	console.log(`  ${zh ? "压力" : "pressure"}: ${pressureLabel(metrics.memory.pressure, zh)}  ·  swap ${formatSize(metrics.memory.swapUsedBytes)}/${formatSize(metrics.memory.swapTotalBytes)}`);
	console.log(chalk.dim(`  app ${formatSize(metrics.memory.appBytes)} · wired ${formatSize(metrics.memory.wiredBytes)} · compressed ${formatSize(metrics.memory.compressedBytes)}`));
	console.log(chalk.cyan(zh ? "\n温度 / 热状态" : "\nThermal"));
	console.log(`  ${metrics.thermal.summary}`);
	console.log(chalk.cyan(zh ? "\n负载" : "\nLoad"));
	console.log(`  ${metrics.loadAvg.join("  ")}`);
	console.log(chalk.cyan(zh ? "\n磁盘" : "\nDisk"));
	console.log(df);
	console.log(chalk.cyan(zh ? "\nCPU 占用较高" : "\nTop CPU"));
	console.log(topCpu || chalk.dim("n/a"));
	console.log(chalk.cyan(zh ? "\n内存占用较高" : "\nTop memory"));
	console.log(topMem || chalk.dim("n/a"));
	console.log();
}
// src/commands/uninstall.ts
async function readBundleId(appPath) {
	try {
		return (await readFile(join(appPath, "Contents", "Info.plist"), "utf8")).match(/<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/)?.[1];
	} catch {
		return;
	}
}
async function findRelated(bundleId, appName) {
	const related = [];
	if (!bundleId) return related;
	const candidates = [
		{
			path: join(P.preferences, `${bundleId}.plist`),
			kind: "Preferences"
		},
		{
			path: join(P.caches, bundleId),
			kind: "Caches"
		},
		{
			path: join(P.logs, bundleId),
			kind: "Logs"
		},
		{
			path: join(P.appSupport, bundleId),
			kind: "Application Support"
		},
		{
			path: join(P.containers, bundleId),
			kind: "Containers"
		},
		{
			path: join(P.savedState, `${bundleId}.savedState`),
			kind: "Saved State"
		},
		{
			path: join(P.launchAgents, `${bundleId}.plist`),
			kind: "LaunchAgent"
		}
	];
	const short = appName.replace(/\.app$/i, "");
	candidates.push({
		path: join(P.appSupport, short),
		kind: "Application Support"
	}, {
		path: join(P.caches, short),
		kind: "Caches"
	});
	for (const c of candidates) {
		if (!await exists(c.path)) continue;
		const size = await getSize(c.path);
		if (size <= 0 && !await exists(c.path)) continue;
		related.push({
			path: c.path,
			size,
			kind: c.kind
		});
	}
	return related;
}
async function runUninstall(opts = {}) {
	const dryRun = opts.dryRun ?? !opts.yes;
	const apps = [];
	for (const root of [P.applications, P.userApplications]) {
		if (!await exists(root)) continue;
		for (const name of await readdir(root)) {
			if (!name.endsWith(".app")) continue;
			const appPath = join(root, name);
			try {
				if (!(await stat(appPath)).isDirectory()) continue;
			} catch {
				continue;
			}
			const bundleId = await readBundleId(appPath);
			const related = await findRelated(bundleId, name);
			apps.push({
				appPath,
				name,
				bundleId,
				related
			});
		}
	}
	if (opts.leftoversOnly) {
		const { scanCategory } = await Promise.resolve().then(() => scanners_exports);
		const items = await scanCategory("leftovers");
		console.log(chalk.bold("\n疑似卸载残留"));
		console.log(chalk.dim("─".repeat(64)));
		for (const i of items.slice(0, 30)) {
			console.log(`  ${formatSize(i.size).padStart(10)}  ${i.name}`);
			console.log(chalk.dim(`             ${shortPath(i.path)}`));
		}
		console.log(chalk.dim(`\n共 ${items.length} 项。删除请用: macctl clean -c leftovers --risky --dry-run\n`));
		return;
	}
	if (!apps.length) {
		console.log(chalk.yellow("未找到可列出的应用。\n"));
		return;
	}
	const selected = await checkbox({
		message: "选择要卸载的应用（空格选择，回车确认）",
		choices: apps.sort((a, b) => a.name.localeCompare(b.name)).map((a) => ({
			name: `${a.name}  ${chalk.dim(a.bundleId ?? "")}  关联 ${a.related.length} 项 / ${formatSize(a.related.reduce((s, r) => s + r.size, 0))}`,
			value: a.appPath
		})),
		pageSize: 15
	});
	if (!selected.length) {
		console.log(chalk.yellow("未选择应用。\n"));
		return;
	}
	const targets = apps.filter((a) => selected.includes(a.appPath));
	for (const app of targets) {
		console.log(chalk.cyan(`\n${app.name}`));
		console.log(`  App: ${shortPath(app.appPath)}`);
		for (const r of app.related) console.log(`  ${r.kind.padEnd(20)} ${formatSize(r.size).padStart(8)}  ${shortPath(r.path)}`);
	}
	if (dryRun) {
		console.log(chalk.yellow("\nDry-run：未删除。加 --yes 执行。\n"));
		return;
	}
	if (!opts.yes) {
		if (!await confirm({
			message: `确认卸载 ${targets.length} 个应用及其关联文件？`,
			default: false
		})) return;
	}
	let freed = 0;
	for (const app of targets) for (const path of [app.appPath, ...app.related.map((r) => r.path)]) {
		const size = await getSize(path);
		const err = await removePath(path);
		if (!err) freed += size;
		else console.log(chalk.red(`  ✗ ${shortPath(path)}: ${err}`));
	}
	console.log(chalk.green(`\n卸载完成，估算释放 ${formatSize(freed)}\n`));
	await appendHistory({
		at: (/* @__PURE__ */ new Date()).toISOString(),
		action: "uninstall",
		dryRun: false,
		freedBytes: freed,
		items: targets.length,
		note: targets.map((t) => t.name).join(", "),
		arch: getPlatformInfo().arch,
		chip: getPlatformInfo().chip
	});
}
// src/commands/history.ts
async function runHistory(opts = {}) {
	if (opts.clear) {
		await clearHistory();
		console.log(chalk.green("历史已清空。\n"));
		return;
	}
	const rows = await readHistory(40);
	if (opts.json) {
		console.log(JSON.stringify({
			path: historyPath(),
			entries: rows
		}, null, 2));
		return;
	}
	console.log();
	console.log(chalk.bold("操作历史"));
	console.log(chalk.dim(historyPath()));
	console.log(chalk.dim("─".repeat(64)));
	if (!rows.length) {
		console.log(chalk.dim("暂无记录。\n"));
		return;
	}
	for (const r of rows) {
		const freed = r.freedBytes != null ? formatSize(r.freedBytes) : "-";
		console.log(`  ${r.at}  ${r.action.padEnd(10)}  dryRun=${r.dryRun}  freed=${freed}  ${r.note ?? ""}`);
	}
	console.log();
}
// src/commands/agent.ts
/**
* Agent-facing plan: scan only, never delete.
*/
async function runAgentPlan(opts = {}) {
	const platform = getPlatformInfo();
	const items = await scanAll({
		includeRisky: !!opts.risky,
		categories: defaultCategories(!!opts.risky)
	});
	const plan = {
		tool: "macctl",
		mode: "plan",
		policy: {
			defaultAction: "scan-select-confirm",
			requireApprovalFor: [
				"risky",
				"leftovers",
				"ios-backups",
				"docker",
				"uninstall"
			],
			neverAutoDelete: [
				"Docker volumes",
				"Ollama models",
				"iOS backups",
				"Mail attachments"
			]
		},
		platform: {
			arch: platform.arch,
			chip: platform.chip,
			chipName: platform.chipName,
			version: platform.version,
			supported: platform.supported
		},
		summary: summarize(items),
		totalBytes: items.reduce((s, i) => s + i.size, 0),
		totalItems: items.length,
		suggestedCommands: [
			"macctl scan --json",
			"macctl clean -a -y",
			opts.risky ? "macctl clean -r -a -y" : "macctl scan -r --json"
		]
	};
	console.log(JSON.stringify(plan, null, 2));
	console.error(chalk.dim(t("agent.stderr")));
}
// src/commands/menubar.ts
function candidates() {
	const here = dirname(fileURLToPath(import.meta.url));
	return [
		join(here, ".."),
		join(homedir(), ".macctl", "app"),
		process.cwd()
	].map((r) => join(r, "menubar", "dist", "MacctlMenu.app"));
}
function findApp() {
	for (const p of candidates()) if (existsSync(join(p, "Contents", "MacOS", "MacctlMenu"))) return p;
	return null;
}
function buildApp() {
	const here = dirname(fileURLToPath(import.meta.url));
	const roots = [join(here, ".."), join(homedir(), ".macctl", "app")];
	for (const root of roots) {
		const script = join(root, "menubar", "build.sh");
		if (!existsSync(script)) continue;
		if (spawnSync("/bin/bash", [script], { stdio: "inherit" }).status === 0) {
			const app = join(root, "menubar", "dist", "MacctlMenu.app");
			if (existsSync(app)) return app;
		}
	}
	return null;
}
async function runMenubar(opts = {}) {
	const zh = detectLocale() === "zh";
	let app = findApp();
	if (!app || opts.build) {
		console.log(chalk.dim(zh ? "编译菜单栏 App…" : "Building menu bar app…"));
		app = buildApp() ?? findApp();
	}
	if (!app) {
		console.error(chalk.red(zh ? "未找到 MacctlMenu.app。请安装 Swift 命令行工具后执行: macctl menubar --build" : "MacctlMenu.app not found. Install Swift CLT, then: macctl menubar --build"));
		process.exitCode = 1;
		return;
	}
	spawn("/usr/bin/open", ["-a", app], {
		detached: true,
		stdio: "ignore"
	}).unref();
	console.log(chalk.green(zh ? `已启动菜单栏：${app}` : `Menu bar started: ${app}`));
	console.log(chalk.dim(zh ? "看屏幕右上角磁盘图标；点开可扫描 / 清理。" : "Look for the drive icon in the menu bar."));
}
// src/commands/update.ts
const INSTALL_URL = "https://raw.githubusercontent.com/Shellingfordh/macctl/main/install.sh";
/** Re-run the official installer (CLI + menubar from latest Release). */
function runUpdate() {
	console.log(chalk.bold(`\n${t("update.title")}\n`));
	console.log(chalk.dim(INSTALL_URL));
	const r = spawnSync("/bin/bash", ["-c", `curl -fsSL '${INSTALL_URL}' | bash`], {
		stdio: "inherit",
		env: process.env
	});
	if (r.status !== 0) {
		console.error(chalk.red(t("update.fail")));
		process.exitCode = r.status ?? 1;
		return;
	}
	console.log(chalk.green(`\n${t("update.done")}\n`));
}
// src/commands/chrome-limit.ts
const PREF_DOMAIN = "com.shellingfordh.macctl.menubar";
const ENABLED_KEY = "macctl.chromeMemoryLimit.enabled";
const GB_KEY = "macctl.chromeMemoryLimit.limitGB";
const RENDERER_KEY = "macctl.chromeMemoryLimit.rendererLimit";
const GB_CHOICES = [
	2,
	3,
	4,
	6,
	8
];
const RENDERER_CHOICES = [
	2,
	3,
	4,
	6,
	8
];
function udGetBool(key, fallback) {
	const r = spawnSync("defaults", [
		"read",
		PREF_DOMAIN,
		key
	], { encoding: "utf8" });
	if (r.status !== 0) return fallback;
	const v = (r.stdout || "").trim().toLowerCase();
	if (v === "1" || v === "true" || v === "yes") return true;
	if (v === "0" || v === "false" || v === "no") return false;
	return fallback;
}
function udGetInt(key, fallback) {
	const r = spawnSync("defaults", [
		"read",
		PREF_DOMAIN,
		key
	], { encoding: "utf8" });
	if (r.status !== 0) return fallback;
	const n = parseInt((r.stdout || "").trim(), 10);
	return Number.isFinite(n) ? n : fallback;
}
function udSet(key, value) {
	if (typeof value === "boolean") spawnSync("defaults", [
		"write",
		PREF_DOMAIN,
		key,
		"-bool",
		value ? "true" : "false"
	]);
	else spawnSync("defaults", [
		"write",
		PREF_DOMAIN,
		key,
		"-int",
		String(value)
	]);
}
function openLimitedChrome(_gb, renderer) {
	if (spawnSync("pgrep", ["-x", "Google Chrome"]).status === 0) {
		console.log(chalk.yellow("Chrome already running — left alone. Quit it first for a capped cold start."));
		return;
	}
	spawnSync("open", [
		"-na",
		"Google Chrome",
		"--args",
		`--renderer-process-limit=${renderer}`
	], { stdio: "inherit" });
}
async function runChromeLimit(opts) {
	const gbRaw = opts.gb ?? opts.limit;
	const wantStatus = opts.status || !opts.on && !opts.off && !opts.open && !gbRaw && !opts.renderers;
	if (gbRaw) {
		const n = parseInt(gbRaw, 10);
		if (!GB_CHOICES.includes(n)) {
			console.error(chalk.red(`gb must be one of: ${GB_CHOICES.join(", ")}`));
			process.exitCode = 1;
			return;
		}
		udSet(GB_KEY, n);
		console.log(chalk.green(`Chrome memory budget → ≤ ${n} GB`));
	}
	if (opts.renderers) {
		const n = parseInt(opts.renderers, 10);
		if (!RENDERER_CHOICES.includes(n)) {
			console.error(chalk.red(`renderers must be one of: ${RENDERER_CHOICES.join(", ")}`));
			process.exitCode = 1;
			return;
		}
		udSet(RENDERER_KEY, n);
		console.log(chalk.green(`Chrome renderer cap → ≤ ${n}`));
	}
	if (opts.on) {
		udSet(ENABLED_KEY, true);
		if (!udGetInt(GB_KEY, 0)) udSet(GB_KEY, 3);
		if (!udGetInt(RENDERER_KEY, 0)) udSet(RENDERER_KEY, 3);
		console.log(chalk.green("Chrome Memory Limit: ON"));
	}
	if (opts.off) {
		udSet(ENABLED_KEY, false);
		console.log(chalk.yellow("Chrome Memory Limit: OFF"));
	}
	if (opts.open) {
		if (!udGetBool(ENABLED_KEY, true)) {
			console.log(chalk.dim("Limit is off — opening normal Chrome"));
			spawnSync("open", ["-a", "Google Chrome"]);
			return;
		}
		openLimitedChrome(udGetInt(GB_KEY, 3), udGetInt(RENDERER_KEY, 3));
	}
	if (wantStatus) {
		const on = udGetBool(ENABLED_KEY, true);
		const gb = udGetInt(GB_KEY, 3);
		const rend = udGetInt(RENDERER_KEY, 3);
		console.log();
		console.log(chalk.bold("Chrome Memory Limit"));
		console.log(chalk.dim("─".repeat(40)));
		console.log(`Enabled:   ${on ? chalk.green("yes") : chalk.yellow("no")}`);
		console.log(`Budget:    ≤ ${gb} GB  (choices: ${GB_CHOICES.join(", ")})`);
		console.log(`Renderers: ≤ ${rend}  (choices: ${RENDERER_CHOICES.join(", ")})`);
		console.log();
		console.log(chalk.dim("macctl chrome-limit --gb 3"));
		console.log(chalk.dim("macctl chrome-limit --renderers 2"));
		console.log(chalk.dim("macctl chrome-limit --open"));
		console.log(chalk.dim("MacctlMenu → Chrome 内存限制 → 内存上限 / 渲染进程"));
		console.log();
	}
}
// src/lib/dns-block.ts
const DNS_SUPPORT = join(homedir(), "Library", "Application Support", "com.shellingfordh.macctl", "dns-block");
const IMPORT_DIR = join(homedir(), "Library", "Application Support", "com.shellingfordh.macctl", "dns-import");
const HOSTS_BEGIN = "# BEGIN macctl-dns-block";
const HOSTS_END = "# END macctl-dns-block";
/** Default remote lists (AdGuard DNS + CHN anti-AD). */
const DEFAULT_SOURCES = [{
	id: "adguard-dns-1",
	name: "AdGuard DNS filter",
	url: "https://filters.adtidy.org/dns/filter_1.txt",
	enabled: true
}, {
	id: "anti-ad-chn",
	name: "CHN: anti-AD",
	url: "https://filters.adtidy.org/dns/filter_21.txt",
	enabled: true
}];
function ensureDirs$1() {
	mkdirSync(join(DNS_SUPPORT, "cache"), { recursive: true });
	mkdirSync(DNS_SUPPORT, { recursive: true });
	const allow = join(DNS_SUPPORT, "allow.txt");
	const custom = join(DNS_SUPPORT, "custom-block.txt");
	if (!existsSync(allow)) writeFileSync(allow, "# macctl DNS allowlist (one domain per line)\n");
	if (!existsSync(custom)) writeFileSync(custom, "# macctl DNS custom block (one domain per line)\n");
	const srcPath = join(DNS_SUPPORT, "sources.json");
	if (!existsSync(srcPath)) writeFileSync(srcPath, JSON.stringify(DEFAULT_SOURCES, null, 2) + "\n");
}
function readState() {
	ensureDirs$1();
	const path = join(DNS_SUPPORT, "state.json");
	let enabled = false;
	let domainCount = 0;
	let updatedAt = null;
	if (existsSync(path)) try {
		const j = JSON.parse(readFileSync(path, "utf8"));
		enabled = !!j.enabled;
		domainCount = Number(j.domainCount) || 0;
		updatedAt = j.updatedAt ?? null;
	} catch {}
	let sources = DEFAULT_SOURCES;
	try {
		sources = JSON.parse(readFileSync(join(DNS_SUPPORT, "sources.json"), "utf8"));
	} catch {}
	return {
		enabled,
		domainCount,
		updatedAt,
		sources
	};
}
function writeState(partial) {
	const next = {
		...readState(),
		...partial
	};
	writeFileSync(join(DNS_SUPPORT, "state.json"), JSON.stringify({
		enabled: next.enabled,
		domainCount: next.domainCount,
		updatedAt: next.updatedAt
	}, null, 2) + "\n");
}
/** Import domains previously exported from AdGuard (if present). */
function seedFromAdGuardImport() {
	ensureDirs$1();
	let block = 0;
	let allow = 0;
	const blockSrc = join(IMPORT_DIR, "domains-from-dns-filter-1.txt");
	const userBlock = join(IMPORT_DIR, "domains-from-user-rules.txt");
	const userAllow = join(IMPORT_DIR, "allow-from-user-rules.txt");
	const filterAllow = join(IMPORT_DIR, "allow-from-dns-filter-1.txt");
	const cacheAg = join(DNS_SUPPORT, "cache", "import-adguard-dns.txt");
	const cacheUser = join(DNS_SUPPORT, "cache", "import-user-block.txt");
	if (existsSync(blockSrc) && !existsSync(cacheAg)) {
		copyFileSync(blockSrc, cacheAg);
		block += countLines(cacheAg);
	}
	if (existsSync(userBlock) && !existsSync(cacheUser)) {
		copyFileSync(userBlock, cacheUser);
		block += countLines(cacheUser);
	}
	const allowPath = join(DNS_SUPPORT, "allow.txt");
	const existing = new Set(parseDomainFile(allowPath));
	for (const f of [userAllow, filterAllow]) {
		if (!existsSync(f)) continue;
		for (const d of parseDomainFile(f)) if (!existing.has(d)) {
			existing.add(d);
			allow += 1;
		}
	}
	if (allow > 0) writeFileSync(allowPath, "# macctl DNS allowlist (one domain per line)\n" + [...existing].sort().join("\n") + "\n");
	return {
		block,
		allow
	};
}
function countLines(path) {
	return readFileSync(path, "utf8").split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith("#")).length;
}
function parseDomainFile(path) {
	if (!existsSync(path)) return [];
	return parseDomainsFromText(readFileSync(path, "utf8"));
}
function parseDomainsFromText(text) {
	const out = /* @__PURE__ */ new Set();
	for (const line of text.split(/\r?\n/)) {
		let s = line.trim();
		if (!s || s.startsWith("!") || s.startsWith("#")) continue;
		if (s.startsWith("@@")) continue;
		if (s.includes("##") || s.includes("#@#") || s.includes("#?#")) continue;
		let m = s.match(/^(?:0\.0\.0\.0|127\.0\.0\.1)\s+(\S+)/i);
		if (m) {
			addDomain(out, m[1]);
			continue;
		}
		m = s.match(/^\|\|([a-z0-9.-]+)\^/i);
		if (m) {
			addDomain(out, m[1]);
			continue;
		}
		if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(s)) addDomain(out, s);
	}
	return [...out];
}
function parseAllowFromText(text) {
	const out = /* @__PURE__ */ new Set();
	for (const line of text.split(/\r?\n/)) {
		const s = line.trim();
		if (!s || s.startsWith("!") || s.startsWith("#")) continue;
		if (s.startsWith("@@")) {
			const m = s.match(/\|\|([a-z0-9.-]+)\^?/i);
			if (m) addDomain(out, m[1]);
			continue;
		}
		if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(s)) addDomain(out, s);
	}
	return [...out];
}
function addDomain(set, raw) {
	const d = raw.toLowerCase().replace(/^\.+|\.+$/g, "");
	if (!d || d === "localhost" || d.includes("/") || d.includes(" ")) return;
	if (!d.includes(".")) return;
	set.add(d);
}
async function refreshRemoteSources() {
	ensureDirs$1();
	const state = readState();
	const ok = [];
	const failed = [];
	for (const src of state.sources.filter((s) => s.enabled)) try {
		const res = await fetch(src.url, { signal: AbortSignal.timeout(12e4) });
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const domains = parseDomainsFromText(await res.text());
		writeFileSync(join(DNS_SUPPORT, "cache", `${src.id}.txt`), domains.sort().join("\n") + "\n");
		ok.push(`${src.id} (${domains.length})`);
	} catch (e) {
		failed.push(`${src.id}: ${e instanceof Error ? e.message : String(e)}`);
	}
	return {
		ok,
		failed
	};
}
function buildMergedHosts() {
	ensureDirs$1();
	const block = /* @__PURE__ */ new Set();
	const cacheDir = join(DNS_SUPPORT, "cache");
	if (existsSync(cacheDir)) for (const name of readdirSync(cacheDir)) {
		if (!name.endsWith(".txt")) continue;
		for (const d of parseDomainFile(join(cacheDir, name))) block.add(d);
	}
	for (const d of parseDomainFile(join(DNS_SUPPORT, "custom-block.txt"))) block.add(d);
	const allow = new Set(parseDomainFile(join(DNS_SUPPORT, "allow.txt")));
	const slim = join(IMPORT_DIR, "standard-user-rules-slim.txt");
	if (existsSync(slim)) for (const d of parseAllowFromText(readFileSync(slim, "utf8"))) allow.add(d);
	for (const a of allow) block.delete(a);
	const domains = [...block].sort();
	const hostsBody = domains.map((d) => `0.0.0.0 ${d}`).join("\n");
	const hash = createHash("sha256").update(hostsBody).digest("hex").slice(0, 16);
	writeFileSync(join(DNS_SUPPORT, "merged-hosts.txt"), `${HOSTS_BEGIN}\n${hostsBody}\n${HOSTS_END}\n`);
	writeFileSync(join(DNS_SUPPORT, "merged-domains.txt"), domains.join("\n") + "\n");
	return {
		domains,
		hostsBody,
		hash
	};
}
/** Apply or remove macctl block section in /etc/hosts (one admin prompt). */
function applyHosts(enable) {
	ensureDirs$1();
	const mergedPath = join(DNS_SUPPORT, "merged-hosts.txt");
	if (enable) {
		if (!existsSync(mergedPath)) buildMergedHosts();
	}
	const scriptPath = join(DNS_SUPPORT, "apply-hosts.sh");
	const qMerged = mergedPath.replace(/'/g, `'\\''`);
	const script = enable ? `#!/bin/bash
set -euo pipefail
HOSTS=/etc/hosts
TMP=$(mktemp)
# strip previous macctl section
awk '
  BEGIN{skip=0}
  /^# BEGIN macctl-dns-block$/{skip=1; next}
  /^# END macctl-dns-block$/{skip=0; next}
  skip==0{print}
' "$HOSTS" > "$TMP"
# ensure trailing newline
[ -s "$TMP" ] && [ "$(tail -c1 "$TMP" | wc -l)" -eq 0 ] || echo >> "$TMP"
echo >> "$TMP"
cat '${qMerged}' >> "$TMP"
# atomic replace
cat "$TMP" > "$HOSTS"
rm -f "$TMP"
dscacheutil -flushcache 2>/dev/null || true
killall -HUP mDNSResponder 2>/dev/null || true
exit 0
` : `#!/bin/bash
set -euo pipefail
HOSTS=/etc/hosts
TMP=$(mktemp)
awk '
  BEGIN{skip=0}
  /^# BEGIN macctl-dns-block$/{skip=1; next}
  /^# END macctl-dns-block$/{skip=0; next}
  skip==0{print}
' "$HOSTS" > "$TMP"
cat "$TMP" > "$HOSTS"
rm -f "$TMP"
dscacheutil -flushcache 2>/dev/null || true
killall -HUP mDNSResponder 2>/dev/null || true
exit 0
`;
	writeFileSync(scriptPath, script, { mode: 493 });
	const apple = `do shell script "/bin/bash " & quoted form of "${scriptPath.replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}" with administrator privileges`;
	const r = spawnSync("osascript", ["-e", apple], {
		encoding: "utf8",
		timeout: 3e5
	});
	if (r.status !== 0) return (r.stderr || r.stdout || "hosts apply failed").trim() || "hosts apply failed";
	if (enable) {
		const { domains } = buildMergedHosts();
		writeState({
			enabled: true,
			domainCount: domains.length,
			updatedAt: (/* @__PURE__ */ new Date()).toISOString()
		});
	} else writeState({
		enabled: false,
		updatedAt: (/* @__PURE__ */ new Date()).toISOString()
	});
	return null;
}
function hostsSectionActive() {
	try {
		return readFileSync("/etc/hosts", "utf8").includes(HOSTS_BEGIN);
	} catch {
		return false;
	}
}
// src/commands/dns-block.ts
async function runDnsBlock(opts) {
	if (opts.seed || opts.sync || opts.on) {
		const seeded = seedFromAdGuardImport();
		if (!opts.json) console.log(chalk.dim(`seed AdGuard import: block files +${seeded.block} lines, allow +${seeded.allow}`));
	}
	if (opts.sync || opts.on) {
		const spin = opts.json ? null : ora({
			text: "Downloading DNS filter lists…",
			discardStdin: false
		}).start();
		const { ok, failed } = await refreshRemoteSources();
		spin?.stop();
		if (!opts.json) {
			for (const s of ok) console.log(chalk.green(`  ✓ ${s}`));
			for (const s of failed) console.log(chalk.yellow(`  ! ${s}`));
		}
	}
	if (opts.status || !opts.on && !opts.off && !opts.sync && !opts.seed) {
		const st = readState();
		const active = hostsSectionActive();
		if (opts.json) {
			console.log(JSON.stringify({
				...st,
				hostsActive: active,
				supportDir: DNS_SUPPORT
			}, null, 2));
			return;
		}
		console.log();
		console.log(chalk.bold("macctl DNS block"));
		console.log(chalk.dim("─".repeat(48)));
		console.log(`Enabled:  ${st.enabled || active ? chalk.green("yes") : chalk.dim("no")}`);
		console.log(`Hosts:    ${active ? chalk.green("section present") : chalk.dim("not applied")}`);
		console.log(`Domains:  ${st.domainCount || "—"}`);
		console.log(`Updated:  ${st.updatedAt || "—"}`);
		console.log(`Dir:      ${DNS_SUPPORT}`);
		console.log();
		console.log(chalk.dim("Sources:"));
		for (const s of st.sources) console.log(`  ${s.enabled ? "●" : "○"} ${s.name}`);
		console.log();
		return;
	}
	if (opts.off) {
		const err = applyHosts(false);
		if (err) {
			console.error(chalk.red(err));
			process.exitCode = 1;
			return;
		}
		console.log(chalk.green("DNS block removed from /etc/hosts"));
		return;
	}
	if (opts.on || opts.sync) {
		const { domains } = buildMergedHosts();
		if (!opts.json) console.log(chalk.dim(`Merged ${domains.length} domains → ${DNS_SUPPORT}/merged-hosts.txt`));
		if (opts.on) {
			const err = applyHosts(true);
			if (err) {
				console.error(chalk.red(err));
				process.exitCode = 1;
				return;
			}
			console.log(chalk.green(`DNS block ON — ${domains.length} domains in /etc/hosts (one admin prompt)`));
		} else console.log(chalk.green("Lists refreshed (not applied). Use: macctl dns-block --on"));
	}
}
// src/lib/adblock-rules.ts
const ADBLOCK_SUPPORT = join(homedir(), "Library", "Application Support", "com.shellingfordh.macctl", "adblock");
const DNS_IMPORT = join(homedir(), "Library", "Application Support", "com.shellingfordh.macctl", "dns-import");
const AG_STANDARD_DB = join(homedir(), "Library/Group Containers/TC3Q7MAJXF.com.adguard.mac/Library/Application Support/com.adguard.mac.adguard/filters/agflm_standard.db");
function ensureDirs() {
	mkdirSync(ADBLOCK_SUPPORT, { recursive: true });
}
function readMeta() {
	const p = join(ADBLOCK_SUPPORT, "meta.json");
	if (!existsSync(p)) return null;
	try {
		return JSON.parse(readFileSync(p, "utf8"));
	} catch {
		return null;
	}
}
/** Split ABP-style text into buckets (cosmetic / network / allow). */
function splitRules(text) {
	const all = [];
	const cosmetic = [];
	const network = [];
	const allow = [];
	const other = [];
	for (const line of text.split(/\r?\n/)) {
		const s = line.trim();
		if (!s) continue;
		if (s.startsWith("!")) {
			all.push(s);
			continue;
		}
		all.push(s);
		if (s.startsWith("@@")) {
			allow.push(s);
			continue;
		}
		if (s.includes("##") || s.includes("#@#") || s.includes("#?#") || s.includes("#$#") || s.includes("#%#")) {
			cosmetic.push(s);
			continue;
		}
		if (s.startsWith("||") || s.startsWith("|http") || s.startsWith("/") || /^(0\.0\.0\.0|127\.0\.0\.1)\s+/i.test(s) || /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(s)) {
			network.push(s);
			continue;
		}
		other.push(s);
	}
	return {
		all,
		cosmetic,
		network,
		allow,
		other
	};
}
function writeBuckets(buckets, source, notes) {
	ensureDirs();
	const header = [
		"! macctl adblock user rules",
		`! synced: ${(/* @__PURE__ */ new Date()).toISOString()}`,
		`! source: ${source}`,
		"!"
	].join("\n");
	writeFileSync(join(ADBLOCK_SUPPORT, "user-rules.txt"), header + "\n" + buckets.all.join("\n") + "\n");
	writeFileSync(join(ADBLOCK_SUPPORT, "cosmetic.txt"), buckets.cosmetic.join("\n") + (buckets.cosmetic.length ? "\n" : ""));
	writeFileSync(join(ADBLOCK_SUPPORT, "network.txt"), buckets.network.join("\n") + (buckets.network.length ? "\n" : ""));
	writeFileSync(join(ADBLOCK_SUPPORT, "allow.txt"), buckets.allow.join("\n") + (buckets.allow.length ? "\n" : ""));
	writeFileSync(join(ADBLOCK_SUPPORT, "other.txt"), buckets.other.join("\n") + (buckets.other.length ? "\n" : ""));
	if (!existsSync(join(ADBLOCK_SUPPORT, "custom-picked.txt"))) writeFileSync(join(ADBLOCK_SUPPORT, "custom-picked.txt"), "! Element-picker rules (written by macctl browser helper)\n");
	const meta = {
		syncedAt: (/* @__PURE__ */ new Date()).toISOString(),
		source,
		total: buckets.all.filter((l) => !l.startsWith("!")).length,
		cosmetic: buckets.cosmetic.length,
		network: buckets.network.length,
		allow: buckets.allow.length,
		other: buckets.other.length,
		notes
	};
	writeFileSync(join(ADBLOCK_SUPPORT, "meta.json"), JSON.stringify(meta, null, 2) + "\n");
	return meta;
}
function readAdGuardUserRulesFromDb() {
	if (!existsSync(AG_STANDARD_DB)) return null;
	const backup = join(DNS_IMPORT, "standard-user-rules.txt");
	if (existsSync(backup) && readFileSync(backup, "utf8").length > 1e4) return readFileSync(backup, "utf8");
	const r = spawnSync("sqlite3", [AG_STANDARD_DB, "SELECT rules_text FROM rules_list WHERE filter_id=-2147483648;"], {
		encoding: "utf8",
		maxBuffer: 67108864
	});
	if (r.status !== 0) return null;
	const text = (r.stdout || "").trim();
	return text.length > 0 ? text : null;
}
function readChromeAdGuardDnrExtras() {
	const p = join(homedir(), "Library/Application Support/Google/Chrome/Default/DNR Extension Rules/bgnkhhnnamicmpeenaelnjfhikgbkllg/rules.json");
	if (!existsSync(p)) return [];
	try {
		const arr = JSON.parse(readFileSync(p, "utf8"));
		const out = [];
		for (const rule of arr) {
			const url = rule.condition?.urlFilter;
			if (!url || rule.action?.type !== "block") continue;
			out.push(`||${url.replace(/^https?:\/\//, "")}^$important`);
		}
		return out;
	} catch {
		return [];
	}
}
/**
* Sync AdGuard-for-Mac user rules (+ Chrome AdGuard DNR customs) into macctl adblock store.
* Prefer the pre-slim backup under dns-import when present.
*/
function syncFromAdGuard() {
	ensureDirs();
	const notes = [];
	let text = "";
	let source = "";
	const backup = join(DNS_IMPORT, "standard-user-rules.txt");
	if (existsSync(backup)) {
		text = readFileSync(backup, "utf8");
		source = "adguard-mac-user-rules-backup";
		notes.push(`imported backup ${backup}`);
		copyFileSync(backup, join(ADBLOCK_SUPPORT, "source-adguard-user-rules.txt"));
	} else {
		const live = readAdGuardUserRulesFromDb();
		if (live) {
			text = live;
			source = "adguard-mac-filters-db";
			notes.push(`imported live DB ${AG_STANDARD_DB}`);
		}
	}
	if (!text.trim()) return {
		ok: false,
		error: "No AdGuard user rules found (backup or DB empty)",
		meta: {
			syncedAt: (/* @__PURE__ */ new Date()).toISOString(),
			source: "none",
			total: 0,
			cosmetic: 0,
			network: 0,
			allow: 0,
			other: 0,
			notes: ["missing rules"]
		}
	};
	const dnr = readChromeAdGuardDnrExtras();
	if (dnr.length) {
		text += "\n! --- Chrome AdGuard DNR customs ---\n" + dnr.join("\n") + "\n";
		notes.push(`merged ${dnr.length} Chrome AdGuard DNR customs`);
	}
	const slim = join(DNS_IMPORT, "standard-user-rules-slim.txt");
	if (existsSync(slim)) notes.push("slim allowlist kept as reference (allow.txt includes @@ from full dump)");
	return {
		ok: true,
		meta: writeBuckets(splitRules(text), source, notes)
	};
}
// src/commands/adblock.ts
async function runAdblock(opts) {
	if (opts.sync) {
		const r = syncFromAdGuard();
		if (opts.json) {
			console.log(JSON.stringify(r, null, 2));
			if (!r.ok) process.exitCode = 1;
			return;
		}
		if (!r.ok) {
			console.error(chalk.red(r.error || "sync failed"));
			process.exitCode = 1;
			return;
		}
		const m = r.meta;
		console.log(chalk.green("AdBlock rules synced into macctl"));
		console.log(chalk.dim(`  dir:      ${ADBLOCK_SUPPORT}`));
		console.log(`  source:   ${m.source}`);
		console.log(`  total:    ${m.total}`);
		console.log(`  cosmetic: ${m.cosmetic}`);
		console.log(`  network:  ${m.network}`);
		console.log(`  allow:    ${m.allow}`);
		console.log(`  other:    ${m.other}`);
		for (const n of m.notes) console.log(chalk.dim(`  · ${n}`));
		console.log();
		console.log(chalk.dim("Element picker (框选拦截) needs a browser helper next — rules store is ready."));
		return;
	}
	const m = readMeta();
	if (opts.json) {
		console.log(JSON.stringify({
			supportDir: ADBLOCK_SUPPORT,
			meta: m
		}, null, 2));
		return;
	}
	console.log();
	console.log(chalk.bold("macctl adblock"));
	console.log(chalk.dim("─".repeat(48)));
	console.log(`Dir: ${ADBLOCK_SUPPORT}`);
	if (!m) console.log(chalk.yellow("Not synced yet. Run: macctl adblock --sync"));
	else {
		console.log(`Synced:   ${m.syncedAt}`);
		console.log(`Source:   ${m.source}`);
		console.log(`Total:    ${m.total}`);
		console.log(`Cosmetic: ${m.cosmetic}`);
		console.log(`Network:  ${m.network}`);
		console.log(`Allow:    ${m.allow}`);
	}
	console.log();
}
// src/index.ts
const program = new Command();
program.name("macctl").description(t("cli.description")).version("0.3.44");
program.command("clean", { isDefault: true }).description(t("cmd.clean")).option("-c, --category <id>", t("opt.category")).option("--categories <ids>", t("opt.categories"), (v) => v.split(",").map((s) => s.trim())).option("-a, --all", t("opt.all")).option("-r, --risky", t("opt.risky")).option("-y, --yes", t("opt.yes")).option("-d, --dry-run", t("opt.dryRun")).option("-v, --verbose", t("opt.verbose")).option("--json", t("opt.json")).action(async (opts) => {
	if (opts.json && !opts.yes && !opts.all && !opts.category && !opts.categories?.length) {
		await runScan({
			category: opts.category,
			risky: opts.risky,
			verbose: opts.verbose,
			json: true
		});
		return;
	}
	await runClean(opts);
});
program.command("scan").description(t("cmd.scan")).option("-c, --category <id>", t("opt.category")).option("-r, --risky", t("opt.risky")).option("-v, --verbose", t("opt.verbose")).option("--json", t("opt.json")).action(async (opts) => {
	await runScan(opts);
});
program.command("analyze").alias("disk").description(t("cmd.analyze")).option("--json", t("opt.json")).action(async (opts) => {
	await runAnalyze(opts);
});
program.command("status").alias("monitor").description(t("cmd.status")).option("--json", t("opt.json")).option("--accurate", "slower CPU sample via top").action((opts) => {
	runMonitor(opts);
});
program.command("uninstall").description(t("cmd.uninstall")).option("--leftovers-only", "leftovers only").option("-y, --yes", t("opt.yes")).option("-d, --dry-run", t("opt.dryRun")).action(async (opts) => {
	await runUninstall(opts);
});
program.command("system").description(t("cmd.system")).option("--dns", "DNS").option("--purgeable", "purgeable").option("--memory", "purge").option("--quicklook", "Quick Look").option("--spotlight", "Spotlight").option("--login-cache", "login items cache").option("--block-appsupport", "scan ≥200MB App Support folders, write config (protected denylist), empty + uchg-lock eligible names").option("--unblock-appsupport", "clear uchg so blocked App Support dirs can refill").option("-d, --dry-run", t("opt.dryRun")).option("-y, --yes", t("opt.yes")).action(async (opts) => {
	await runSystem({
		...opts,
		blockAppsupport: opts.blockAppsupport,
		unblockAppsupport: opts.unblockAppsupport
	});
});
program.command("history").description(t("cmd.history")).option("--clear", "clear").option("--json", t("opt.json")).action(async (opts) => {
	await runHistory(opts);
});
program.command("categories").description(t("cmd.categories")).action(() => {
	listCategories();
});
program.command("agent").description(t("cmd.agent")).option("-r, --risky", t("opt.risky")).action(async (opts) => {
	await runAgentPlan(opts);
});
program.command("menubar").alias("gui").description(t("cmd.menubar")).option("--build", t("opt.menubarBuild")).action(async (opts) => {
	await runMenubar(opts);
});
program.command("update").description(t("cmd.update")).action(() => {
	runUpdate();
});
program.command("chrome-limit").description("Chrome Memory Limit (default ON · GB budget + renderer cap)").option("--on", "enable (default)").option("--off", "disable").option("--open", "launch Chrome with limits").option("--status", "show status").option("--gb <n>", "memory budget GB: 2|3|4|6|8").option("--renderers <n>", "cap renderers: 2|3|4|6|8").option("--limit <n>", "alias for --gb").action(async (opts) => {
	await runChromeLimit(opts);
});
program.command("dns-block").description("DNS domain block via /etc/hosts (AdGuard lists + allowlist)").option("--status", "show status").option("--sync", "download/refresh filter lists").option("--seed", "import AdGuard export if present").option("--on", "merge lists and apply to /etc/hosts (admin once)").option("--off", "remove macctl section from /etc/hosts").option("--json", t("opt.json")).action(async (opts) => {
	await runDnsBlock(opts);
});
program.command("adblock").description("Sync / show ABP cosmetic+network rules (from AdGuard)").option("--status", "show status").option("--sync", "import AdGuard user rules into macctl store").option("--json", t("opt.json")).action(async (opts) => {
	await runAdblock({
		status: opts.status || !opts.sync && !opts.json,
		sync: opts.sync,
		json: opts.json
	});
});
program.command("doctor").description(t("cmd.doctor")).action(() => {
	const p = getPlatformInfo();
	console.log();
	console.log(chalk.bold(t("doctor.title")));
	console.log(chalk.dim("─".repeat(48)));
	console.log(`OS:       darwin ${p.version} (${p.build})`);
	console.log(`Arch:     ${p.arch}`);
	console.log(`Chip:     ${p.chipName} (${p.chip})`);
	console.log(`Node:     ${p.node}`);
	console.log(`${t("doctor.supported")}${p.supported ? chalk.green(" yes") : chalk.red(" no")}`);
	console.log();
	if (!p.supported) process.exitCode = 1;
});
program.parseAsync(process.argv).catch((err) => {
	console.error(chalk.red(err instanceof Error ? err.message : String(err)));
	process.exit(1);
});
export {};
