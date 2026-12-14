#!/usr/bin/env node
import { Command } from "commander";
import chalk from "chalk";
import { arch, cpus, freemem, homedir, platform, release, totalmem } from "os";
import { execFile, execFileSync, spawn } from "child_process";
import ora from "ora";
import { access, appendFile, lstat, mkdir, readFile, readdir, rm, stat, writeFile } from "fs/promises";
import { extname, join, resolve } from "path";
import { constants, existsSync } from "fs";
import { promisify } from "util";
import confirm from "@inquirer/confirm";
import checkbox from "@inquirer/checkbox";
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
function getPlatformInfo$1() {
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
function archNotes(info = getPlatformInfo$1()) {
	const notes = [];
	if (info.chip === "apple-silicon") {
		notes.push("Apple Silicon: Homebrew 默认前缀 /opt/homebrew");
		notes.push("Rosetta 路径 /usr/local 也可能存在（Intel 转译软件）");
	} else if (info.chip === "intel") notes.push("Intel: Homebrew 默认前缀 /usr/local");
	notes.push("清理规则本身与芯片无关；Docker / Xcode / 浏览器路径在两边通用");
	return notes;
}
// src/types.ts
const CATEGORIES = {
	trash: {
		id: "trash",
		name: "废纸篓",
		group: "系统垃圾",
		description: "~/.Trash",
		risk: "safe"
	},
	temp: {
		id: "temp",
		name: "临时文件",
		group: "系统垃圾",
		description: "/tmp 与用户临时目录",
		risk: "safe"
	},
	"user-cache": {
		id: "user-cache",
		name: "用户缓存",
		group: "系统垃圾",
		description: "~/Library/Caches（排除浏览器与开发缓存）",
		risk: "moderate"
	},
	"user-logs": {
		id: "user-logs",
		name: "用户日志",
		group: "系统垃圾",
		description: "~/Library/Logs",
		risk: "moderate"
	},
	browser: {
		id: "browser",
		name: "浏览器缓存",
		group: "浏览器",
		description: "Safari/Chrome/Firefox/Edge/Brave/Arc 等缓存（不含 Cookie/密码）",
		risk: "safe"
	},
	dev: {
		id: "dev",
		name: "开发缓存",
		group: "开发环境",
		description: "npm/yarn/pnpm/bun、pip、Cargo、Go、Xcode、Android、JetBrains 等",
		risk: "moderate"
	},
	apps: {
		id: "apps",
		name: "应用缓存",
		group: "应用",
		description: "Adobe/Steam/Teams/Discord/Spotify 等",
		risk: "moderate"
	},
	finder: {
		id: "finder",
		name: "Finder 垃圾",
		group: "系统垃圾",
		description: "QuickLook、字体缓存、.DS_Store",
		risk: "safe"
	},
	installer: {
		id: "installer",
		name: "安装包残留",
		group: "存储",
		description: "Downloads 中较旧的 DMG/PKG/ZIP",
		risk: "risky"
	},
	leftovers: {
		id: "leftovers",
		name: "卸载残留",
		group: "应用",
		description: "已卸载应用留下的 Preferences/Caches/Containers/LaunchAgents",
		risk: "risky"
	},
	homebrew: {
		id: "homebrew",
		name: "Homebrew",
		group: "开发环境",
		description: "brew 下载缓存（Intel 与 Apple Silicon 双前缀）",
		risk: "moderate"
	},
	docker: {
		id: "docker",
		name: "Docker 可回收项",
		group: "开发环境",
		description: "仅预览 dangling / stopped 提示，不触碰 Volume",
		risk: "risky"
	},
	"large-files": {
		id: "large-files",
		name: "大文件",
		group: "存储",
		description: "用户目录下超过阈值的大文件预览",
		risk: "risky"
	},
	"ios-backups": {
		id: "ios-backups",
		name: "iOS 备份",
		group: "备份",
		description: "MobileSync 本地备份（用户数据）",
		risk: "risky"
	},
	"mail-attachments": {
		id: "mail-attachments",
		name: "邮件附件",
		group: "存储",
		description: "Mail Downloads",
		risk: "risky"
	},
	duplicates: {
		id: "duplicates",
		name: "重复文件",
		group: "存储",
		description: "Downloads 同名同大小候选（需人工确认）",
		risk: "risky"
	},
	"launch-orphans": {
		id: "launch-orphans",
		name: "孤儿启动项",
		group: "系统维护",
		description: "指向不存在 App 的 LaunchAgents",
		risk: "moderate"
	}
};
// src/lib/fs.ts
const execFileAsync = promisify(execFile);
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
function isProtected(path) {
	const r = resolve(path);
	if (r === "/" || r === HOME$1) return true;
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
			const { stdout } = await execFileAsync("/usr/bin/du", ["-sk", path], {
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
async function removePath(path) {
	if (isProtected(path)) return "PROTECTED_PATH";
	try {
		await rm(path, {
			recursive: true,
			force: true
		});
		return null;
	} catch (e) {
		return e instanceof Error ? e.message : String(e);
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
	launchAgents: join(HOME, "Library", "LaunchAgents"),
	savedState: join(HOME, "Library", "Saved Application State"),
	iosBackups: join(HOME, "Library", "Application Support", "MobileSync", "Backup"),
	mailDownloads: join(HOME, "Library", "Containers", "com.apple.mail", "Data", "Library", "Mail Downloads"),
	chrome: join(HOME, "Library", "Caches", "Google", "Chrome"),
	safari: join(HOME, "Library", "Caches", "com.apple.Safari"),
	firefox: join(HOME, "Library", "Caches", "Firefox", "Profiles"),
	arc: join(HOME, "Library", "Caches", "company.thebrowser.Browser"),
	edge: join(HOME, "Library", "Caches", "com.microsoft.edgemac"),
	brave: join(HOME, "Library", "Caches", "BraveSoftware", "Brave-Browser"),
	chromium: join(HOME, "Library", "Caches", "Chromium"),
	opera: join(HOME, "Library", "Caches", "com.operasoftware.Opera"),
	vivaldi: join(HOME, "Library", "Caches", "Vivaldi"),
	npm: join(HOME, ".npm", "_cacache"),
	yarn: join(HOME, "Library", "Caches", "Yarn"),
	pnpm: join(HOME, "Library", "pnpm", "store"),
	bun: join(HOME, ".bun", "install", "cache"),
	pip: join(HOME, ".cache", "pip"),
	poetry: join(HOME, "Library", "Caches", "pypoetry"),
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
	steam: join(HOME, "Library", "Application Support", "Steam", "appcache"),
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
	quicklook: join(HOME, "Library", "Caches", "com.apple.QuickLook.thumbnailcache"),
	fonts: join(HOME, "Library", "Caches", "com.apple.ATS")
};
/** Caches that belong to dedicated scanners — skip in generic user-cache sweep. */
const RESERVED_CACHE_NAMES = /* @__PURE__ */ new Set([
	"Google",
	"com.apple.Safari",
	"Firefox",
	"company.thebrowser.Browser",
	"com.microsoft.edgemac",
	"BraveSoftware",
	"Chromium",
	"com.operasoftware.Opera",
	"Vivaldi",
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
// src/scanners/index.ts
var scanners_exports = /* @__PURE__ */ __exportAll({ scanCategory: () => scanCategory });
const DEFAULT_SAFE = [
	"trash",
	"temp",
	"finder",
	"browser",
	"user-cache",
	"user-logs",
	"dev",
	"apps",
	"homebrew",
	"launch-orphans"
];
const RISKY = [
	"installer",
	"leftovers",
	"docker",
	"large-files",
	"ios-backups",
	"mail-attachments",
	"duplicates"
];
function defaultCategories(includeRisky = false) {
	return includeRisky ? [...DEFAULT_SAFE, ...RISKY] : [...DEFAULT_SAFE];
}
async function scanAll(options = {}) {
	return (await mapPool(options.categories?.length ? options.categories : defaultCategories(options.includeRisky), 4, async (id) => {
		options.onProgress?.(CATEGORIES[id]?.name ?? id);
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
			rebuildable: true
		}]);
		case "temp": return scanTemp();
		case "user-cache": return scanUserCache();
		case "user-logs": return named([{
			name: "User Logs",
			path: P.logs,
			category: id,
			risk: "moderate",
			rebuildable: true
		}]);
		case "browser": return named([
			{
				name: "Chrome Cache",
				path: P.chrome,
				category: id,
				risk: "safe",
				rebuildable: true,
				note: "不含 Cookie/密码"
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
				note: "归档可能需要保留"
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
		case "apps": return named([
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
				name: "Steam appcache",
				path: P.steam,
				category: id,
				risk: "moderate",
				rebuildable: true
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
				note: "可能含媒体缓存，请确认"
			}
		]);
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
			note: "用户附件，勿当垃圾"
		}]);
		case "duplicates": return scanDuplicates();
		case "launch-orphans": return scanLaunchOrphans();
		default: return [];
	}
}
async function scanTemp() {
	return named([{
		name: "/tmp",
		path: P.tmp,
		category: "temp",
		risk: "safe",
		rebuildable: true
	}]);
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
		P.documents,
		join(HOME, "Projects")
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
async function scanDuplicates() {
	if (!await exists(P.downloads)) return [];
	const map = /* @__PURE__ */ new Map();
	try {
		for (const name of await readdir(P.downloads)) {
			const path = join(P.downloads, name);
			try {
				const s = await stat(path);
				if (!s.isFile() || s.size < 1048576) continue;
				const key = `${name.toLowerCase()}::${s.size}`;
				const arr = map.get(key) ?? [];
				arr.push({
					path,
					size: s.size,
					name
				});
				map.set(key, arr);
			} catch {}
		}
	} catch {
		return [];
	}
	const out = [];
	for (const group of map.values()) {
		if (group.length < 2) continue;
		for (const dup of group.slice(1)) out.push({
			path: dup.path,
			size: dup.size,
			name: `可能重复 · ${dup.name}`,
			isDirectory: false,
			risk: "risky",
			category: "duplicates",
			rebuildable: false,
			note: "仅按文件名+大小，未做内容哈希"
		});
	}
	return out.slice(0, 40);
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
		name: CATEGORIES[id].name,
		group: CATEGORIES[id].group,
		risk: CATEGORIES[id].risk,
		...v
	})).sort((a, b) => b.size - a.size);
}
// src/lib/size.ts
function formatSize(bytes) {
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
	return `${n < 10 && i > 0 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}
// src/commands/shared.ts
function shortPath(p) {
	return p.startsWith(HOME) ? p.replace(HOME, "~") : p;
}
function printScanTable(items, verbose = false) {
	const rows = summarize(items);
	console.log();
	console.log(chalk.bold("扫描结果"));
	console.log(chalk.dim("─".repeat(64)));
	let total = 0;
	for (const row of rows) {
		total += row.size;
		const icon = row.risk === "safe" ? chalk.green("●") : row.risk === "moderate" ? chalk.yellow("●") : chalk.red("●");
		console.log(`  ${icon} ${row.name.padEnd(16)} ${formatSize(row.size).padStart(10)}  ${chalk.dim(`${row.count} 项 · ${row.group}`)}`);
	}
	console.log(chalk.dim("─".repeat(64)));
	console.log(`  ${chalk.bold(formatSize(total).padStart(10))}  可清理估算（逻辑大小）`);
	if (verbose) {
		console.log(chalk.cyan("\n最大条目"));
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
		console.error(chalk.red(`未知分类: ${id}`));
		process.exitCode = 1;
		return;
	}
	const platform = getPlatformInfo$1();
	const interactive = !opts.json && !!process.stdout.isTTY;
	const spinner = interactive ? ora({
		text: "扫描中…",
		discardStdin: false
	}).start() : null;
	if (!opts.json && !interactive) console.error(chalk.dim("扫描中…"));
	let items;
	try {
		items = await scanAll({
			categories,
			includeRisky: opts.risky,
			onProgress: (label) => {
				if (spinner) spinner.text = `扫描中 · ${label}`;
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
	console.log(chalk.dim(`平台: ${platform.chipName} · ${platform.arch} · macOS ${platform.version}`));
	printScanTable(items, opts.verbose);
	if (!opts.risky) console.log(chalk.dim("提示: 加 --risky 可包含安装包、卸载残留、iOS 备份、大文件等"));
	console.log(chalk.dim(`合计估算 ${formatSize(items.reduce((s, i) => s + i.size, 0))}（APFS 实际可释放空间可能更少）\n`));
}
function listCategories() {
	console.log();
	console.log(chalk.bold("macctl 分类"));
	console.log(chalk.dim("─".repeat(64)));
	const groups = /* @__PURE__ */ new Map();
	for (const c of Object.values(CATEGORIES)) {
		const arr = groups.get(c.group) ?? [];
		arr.push(c);
		groups.set(c.group, arr);
	}
	for (const [group, cats] of groups) {
		console.log(chalk.cyan(`\n${group}`));
		for (const c of cats) {
			const icon = c.risk === "safe" ? chalk.green("●") : c.risk === "moderate" ? chalk.yellow("●") : chalk.red("●");
			console.log(`  ${icon} ${c.id.padEnd(18)} ${chalk.dim(c.description)}`);
		}
	}
	console.log(chalk.dim("\n安全: ● safe  ● moderate  ● risky（需 --risky）\n"));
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
		text: "扫描中…",
		discardStdin: false
	}).start() : null;
	if (!opts.json && !interactive) console.error(chalk.dim("扫描中…"));
	let items;
	try {
		items = await scanAll({
			categories: scanIds,
			includeRisky: opts.risky,
			onProgress: (label) => {
				if (spinner) spinner.text = `扫描中 · ${label}`;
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
			items: actionable
		}, null, 2));
		return;
	}
	printScanTable(actionable, true);
	if (actionable.length === 0) {
		console.log(chalk.green("没有可清理项。\n"));
		return;
	}
	if (dryRun) {
		console.log(chalk.yellow("仅预览，未删除。去掉 --dry-run 即开始清理。\n"));
		await appendHistory({
			at: (/* @__PURE__ */ new Date()).toISOString(),
			action: "clean",
			dryRun: true,
			categories: [...new Set(actionable.map((i) => i.category))],
			freedBytes: actionable.reduce((s, i) => s + i.size, 0),
			items: actionable.length,
			arch: getPlatformInfo().arch,
			chip: getPlatformInfo().chip
		});
		return;
	}
	if (!opts.yes) {
		if (!await confirm({
			message: `删除 ${actionable.length} 项（约 ${formatSize(actionable.reduce((s, i) => s + i.size, 0))}）？`,
			default: true
		})) {
			console.log(chalk.yellow("已取消。\n"));
			return;
		}
	}
	let freed = 0;
	let okCount = 0;
	const errors = [];
	for (const item of actionable) {
		const err = await removePath(item.path);
		if (err) errors.push(`${shortPath(item.path)}: ${err}`);
		else {
			freed += item.size;
			okCount += 1;
		}
	}
	console.log(chalk.green(`\n已删除 ${okCount} 项，估算释放 ${formatSize(freed)}`));
	if (errors.length) {
		console.log(chalk.red(`失败 ${errors.length} 项`));
		for (const e of errors.slice(0, 10)) console.log(chalk.dim(`  ${e}`));
	}
	console.log();
	await appendHistory({
		at: (/* @__PURE__ */ new Date()).toISOString(),
		action: "clean",
		dryRun: false,
		categories: [...new Set(actionable.map((i) => i.category))],
		freedBytes: freed,
		items: okCount,
		arch: getPlatformInfo().arch,
		chip: getPlatformInfo().chip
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
	const platform = getPlatformInfo$1();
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
	if (!tasks.length) {
		console.log(chalk.yellow("\n未指定维护任务。可用: --dns --purgeable --memory --quicklook --spotlight\n"));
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
		arch: getPlatformInfo$1().arch,
		chip: getPlatformInfo$1().chip
	});
}
// src/commands/monitor.ts
function runMonitor(opts = {}) {
	const p = getPlatformInfo$1();
	let load = "";
	let topCpu = "";
	try {
		load = execFileSync("/usr/bin/uptime", { encoding: "utf8" }).trim();
	} catch {}
	try {
		topCpu = execFileSync("/bin/ps", ["-amcwwwxo", "pid,%cpu,rss,comm"], { encoding: "utf8" }).trim().split("\n").slice(0, 8).join("\n");
	} catch {}
	let df = "";
	try {
		df = execFileSync("/bin/df", ["-h", "/"], { encoding: "utf8" }).trim();
	} catch {}
	const payload = {
		platform: p,
		load,
		disk: df,
		top: topCpu,
		memory: {
			total: formatSize(p.memoryTotalGb * 1024 ** 3),
			freeApprox: formatSize(p.memoryFreeGb * 1024 ** 3)
		}
	};
	if (opts.json) {
		console.log(JSON.stringify(payload, null, 2));
		return;
	}
	console.log();
	console.log(chalk.bold("macctl status"));
	console.log(chalk.dim("─".repeat(48)));
	console.log(`${p.chipName} · ${p.arch} · macOS ${p.version}`);
	console.log(`内存约 ${p.memoryFreeGb}GB 可用 / ${p.memoryTotalGb}GB`);
	if (load) console.log(load);
	console.log(chalk.cyan("\n磁盘"));
	console.log(df);
	console.log(chalk.cyan("\nCPU 占用较高的进程"));
	console.log(topCpu);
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
		arch: getPlatformInfo$1().arch,
		chip: getPlatformInfo$1().chip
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
* Cursor / Codex / Claude 应先拿 JSON 计划，再经用户审批后调用 clean --yes。
*/
async function runAgentPlan(opts = {}) {
	const platform = getPlatformInfo$1();
	const items = await scanAll({
		includeRisky: !!opts.risky,
		categories: defaultCategories(!!opts.risky)
	});
	const plan = {
		tool: "macctl",
		mode: "plan",
		policy: {
			defaultAction: "dry-run",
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
			"macctl --json",
			"macctl clean -y",
			opts.risky ? "macctl clean -r -y" : "macctl -r --json"
		]
	};
	console.log(JSON.stringify(plan, null, 2));
	console.error(chalk.dim("（stderr）Agent 请勿直接删除；将计划展示给用户确认后再执行 clean --yes"));
}
// src/index.ts
const program = new Command();
program.name("macctl").description("macOS 清理工具（Intel / Apple Silicon）— 直接 macctl 即扫描").version("0.1.0").option("-c, --category <id>", "只处理一个分类").option("-r, --risky", "包含高风险分类").option("-v, --verbose", "列出最大条目").option("--json", "JSON 输出").action(async (opts) => {
	await runScan({
		category: opts.category,
		risky: opts.risky,
		verbose: opts.verbose,
		json: opts.json
	});
});
program.command("scan").description("扫描可清理项").option("-c, --category <id>", "只扫一个分类").option("-r, --risky", "包含高风险分类").option("-v, --verbose", "列出最大条目").option("--json", "JSON 输出").action(async (opts) => {
	await runScan(opts);
});
program.command("clean").description("直接清理（确认后删除；加 --yes 跳过确认）").option("-c, --category <id>", "只清理一个分类").option("--categories <ids>", "逗号分隔多个分类", (v) => v.split(",").map((s) => s.trim())).option("-a, --all", "清理默认安全/中等分类").option("-r, --risky", "允许高风险分类").option("-y, --yes", "跳过确认，直接删").option("-d, --dry-run", "只预览不删除").option("--json", "JSON 输出").action(async (opts) => {
	await runClean(opts);
});
program.command("analyze").alias("disk").description("磁盘分析").option("--json", "JSON 输出").action(async (opts) => {
	await runAnalyze(opts);
});
program.command("status").alias("monitor").description("系统状态").option("--json", "JSON 输出").action((opts) => {
	runMonitor(opts);
});
program.command("uninstall").description("卸载应用 / 查残留").option("--leftovers-only", "只扫卸载残留").option("-y, --yes", "跳过确认").option("-d, --dry-run", "只预览").action(async (opts) => {
	await runUninstall(opts);
});
program.command("system").description("系统维护").option("--dns", "刷新 DNS").option("--purgeable", "释放可清除空间").option("--memory", "purge 内存").option("--quicklook", "重置 Quick Look").option("--spotlight", "重建 Spotlight").option("-d, --dry-run", "只预览").option("-y, --yes", "执行").action(async (opts) => {
	await runSystem(opts);
});
program.command("history").description("操作历史").option("--clear", "清空").option("--json", "JSON 输出").action(async (opts) => {
	await runHistory(opts);
});
program.command("categories").description("分类列表").action(() => {
	listCategories();
});
program.command("agent").description("Agent 计划 JSON（只读）").option("-r, --risky", "含高风险").action(async (opts) => {
	await runAgentPlan(opts);
});
program.command("doctor").description("架构检查").action(() => {
	const p = getPlatformInfo$1();
	console.log();
	console.log(chalk.bold("macctl doctor"));
	console.log(chalk.dim("─".repeat(48)));
	console.log(`OS:       darwin ${p.version} (${p.build})`);
	console.log(`Arch:     ${p.arch}`);
	console.log(`Chip:     ${p.chipName} (${p.chip})`);
	console.log(`Node:     ${p.node}`);
	console.log(`Supported:${p.supported ? chalk.green(" yes") : chalk.red(" no")}`);
	console.log();
	if (!p.supported) process.exitCode = 1;
});
program.parseAsync(process.argv).catch((err) => {
	console.error(chalk.red(err instanceof Error ? err.message : String(err)));
	process.exit(1);
});
export {};
