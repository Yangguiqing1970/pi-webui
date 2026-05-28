import { spawn, exec } from "child_process";
import { createServer } from "http";
import { readFileSync, readdirSync, statSync, existsSync } from "fs";
import { join, dirname, resolve, sep, basename } from "path";
import { fileURLToPath } from "url";
import { WebSocketServer } from "ws";
import express from "express";
import multer from "multer";
import { homedir } from "os";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(__dirname, "public");
const HOME = homedir();

// ---- Express static server ----
const app = express();
app.use(express.static(PUBLIC_DIR));
app.use(express.json());

// API: status
app.get("/api/status", (_req, res) => {
  res.json({ status: "running", piConnected: piProc !== null && !piKilled });
});

// API: models
app.get("/api/models", (_req, res) => {
  // 返回可用模型列表 + 当前模型
  const models = [
    { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro", provider: "DeepSeek" },
    { id: "deepseek-v4-flash", name: "DeepSeek V4 Flash", provider: "DeepSeek" },
    { id: "claude-sonnet-4-20250514", name: "Claude Sonnet 4", provider: "Anthropic" },
    { id: "claude-3-5-sonnet-20241022", name: "Claude 3.5 Sonnet", provider: "Anthropic" },
    { id: "claude-3-opus-20240229", name: "Claude 3 Opus", provider: "Anthropic" },
    { id: "gpt-4o", name: "GPT-4o", provider: "OpenAI" },
    { id: "gpt-4-turbo", name: "GPT-4 Turbo", provider: "OpenAI" },
    { id: "deepseek-chat", name: "DeepSeek V3", provider: "DeepSeek" },
    { id: "deepseek-reasoner", name: "DeepSeek R1", provider: "DeepSeek" },
    { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash", provider: "Google" },
    { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro", provider: "Google" },
  ];
  res.json({ models, current: currentModelId });
});

// ==================== File Browser API ====================

function isSafePath(userPath) {
  const abs = resolve(userPath);
  // 允许访问整个文件系统（限制：拒绝访问某些系统目录）
  if (process.platform === "win32") {
    // Windows: 拒绝访问 C:\Windows\System32\config 等敏感路径
    const badPaths = [
      resolve("C:\\Windows\\System32\\config"),
    ];
    return !badPaths.some(bp => abs.startsWith(bp));
  }
  return true;
}

app.get("/api/files", (req, res) => {
  try {
    let dirPath = req.query.path;
    if (!dirPath) {
      dirPath = process.cwd();
    }
    const absPath = resolve(dirPath);
    if (!existsSync(absPath)) {
      return res.status(404).json({ error: "Path not found" });
    }
    if (!isSafePath(absPath)) {
      return res.status(403).json({ error: "Access denied" });
    }
    const stat = statSync(absPath);
    if (!stat.isDirectory()) {
      return res.status(400).json({ error: "Not a directory" });
    }

    const items = readdirSync(absPath)
      .map(name => {
        const full = join(absPath, name);
        try {
          const s = statSync(full);
          return {
            name,
            path: full,
            isDirectory: s.isDirectory(),
            size: s.size,
            mtime: s.mtimeMs,
          };
        } catch {
          return {
            name,
            path: full,
            isDirectory: false,
            size: 0,
            mtime: 0,
            error: true,
          };
        }
      })
      .sort((a, b) => {
        // 目录在前，文件在后，然后按名称排序
        if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

    // 父目录
    const parent = dirname(absPath);
    res.json({
      path: absPath,
      parent: parent !== absPath ? parent : null,
      items,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/file", (req, res) => {
  try {
    let filePath = req.query.path;
    if (!filePath) {
      return res.status(400).json({ error: "Missing path" });
    }
    const absPath = resolve(filePath);
    if (!existsSync(absPath)) {
      return res.status(404).json({ error: "File not found" });
    }
    if (!isSafePath(absPath)) {
      return res.status(403).json({ error: "Access denied" });
    }
    const stat = statSync(absPath);
    if (stat.isDirectory()) {
      return res.status(400).json({ error: "Path is a directory, use /api/files" });
    }
    // 只允许读取文本文件（按扩展名判断）
    const ext = basename(absPath).toLowerCase();
    const textExts = [".txt", ".md", ".js", ".ts", ".json", ".html", ".css", ".py",
      ".java", ".c", ".cpp", ".h", ".hpp", ".rs", ".go", ".rb", ".php", ".xml",
      ".yml", ".yaml", ".toml", ".ini", ".cfg", ".sh", ".bat", ".ps1", ".env",
      ".gitignore", ".dockerfile", "dockerfile", ".sql", ".vue", ".svelte", ".jsx",
      ".tsx", ".scss", ".less", ".svg", ".log", ".csv"];
    const isText = textExts.some(e => absPath.toLowerCase().endsWith(e)) || ext === "";
    if (!isText) {
      return res.status(400).json({ error: "Binary file not supported" });
    }
    const maxSize = 1024 * 500; // 500KB
    if (stat.size > maxSize) {
      return res.status(400).json({ error: "File too large" });
    }
    const content = readFileSync(absPath, "utf-8");
    res.json({
      path: absPath,
      name: basename(absPath),
      size: stat.size,
      content,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ==================== Products API ====================
// 产品文件扩展名：生成的报告、文档、数据等
const PRODUCT_EXTS = new Set([
  ".md", ".txt", ".html", ".pdf", ".docx", ".xlsx", ".pptx",
  ".csv", ".json", ".xml", ".yaml", ".yml", ".svg", ".png", ".jpg", ".jpeg",
]);

app.get("/api/products", (req, res) => {
  try {
    const cwd = process.cwd();
    if (!existsSync(cwd)) {
      return res.json({ path: cwd, items: [] });
    }
    const entries = readdirSync(cwd);
    const items = [];
    for (const name of entries) {
      const full = join(cwd, name);
      try {
        const s = statSync(full);
        if (s.isDirectory()) continue;
        const ext = name.toLowerCase().substring(name.lastIndexOf("."));
        if (!PRODUCT_EXTS.has(ext)) continue;
        items.push({
          name,
          path: full,
          size: s.size,
          mtime: s.mtimeMs,
          ext,
        });
      } catch {}
    }
    // 按修改时间降序（最新的在前）
    items.sort((a, b) => b.mtime - a.mtime);
    res.json({ path: cwd, items });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ==================== File Upload API ====================
const uploadDir = process.cwd();
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    // 保留原始文件名，如果存在则添加时间戳
    const ext = file.originalname.includes('.') ? file.originalname.substring(file.originalname.lastIndexOf('.')) : '';
    const nameWithoutExt = ext ? file.originalname.slice(0, -ext.length) : file.originalname;
    const destPath = join(uploadDir, file.originalname);
    if (existsSync(destPath)) {
      cb(null, `${nameWithoutExt}_${Date.now()}${ext}`);
    } else {
      cb(null, file.originalname);
    }
  },
});
const upload = multer({ storage, limits: { fileSize: 50 * 1024 * 1024 } }); // 50MB

app.post("/api/upload", upload.single("file"), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: "No file uploaded" });
  }
  res.json({
    success: true,
    name: req.file.originalname,
    path: req.file.path,
    size: req.file.size,
  });
});

// 原始文件访问（用于图片预览等）
app.get("/api/file/raw", (req, res) => {
  try {
    const absPath = resolve(req.query.path || "");
    if (!existsSync(absPath)) return res.status(404).json({ error: "File not found" });
    res.sendFile(absPath);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/products/open", (req, res) => {
  try {
    let filePath = req.query.path;
    if (!filePath) {
      return res.status(400).json({ error: "Missing path" });
    }
    const absPath = resolve(filePath);
    if (!existsSync(absPath)) {
      return res.status(404).json({ error: "File not found" });
    }
    // 在系统文件管理器中打开
    const cmd = process.platform === "win32"
      ? `explorer /select,"${absPath}"`
      : process.platform === "darwin"
        ? `open -R "${absPath}"`
        : `xdg-open "${dirname(absPath)}"`;
    exec(cmd);
    res.json({ success: true, path: absPath });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ==================== Skills API ====================

function findSkillDirs() {
  const locations = [];

  // 全局技能目录
  const globalDirs = [
    join(HOME, ".pi", "agent", "skills"),
    join(HOME, ".agents", "skills"),
  ];
  globalDirs.forEach(d => {
    if (existsSync(d)) locations.push(d);
  });

  // 项目技能目录
  const projectDirs = [
    join(process.cwd(), ".pi", "skills"),
    join(process.cwd(), ".agents", "skills"),
  ];
  projectDirs.forEach(d => {
    if (existsSync(d)) locations.push(d);
  });

  // 向上查找 .agents/skills
  let cwd = process.cwd();
  while (true) {
    const parent = dirname(cwd);
    const agentsSkills = join(parent, ".agents", "skills");
    if (existsSync(agentsSkills) && !locations.includes(agentsSkills)) {
      locations.push(agentsSkills);
    }
    if (parent === cwd) break;
    cwd = parent;
  }

  return locations;
}

function parseSkillMd(skillMd, entryName) {
  try {
    const content = readFileSync(skillMd, "utf-8");
    let name = entryName;
    let description = "";
    const fmMatch = content.match(/^---\s*\n([\s\S]*?)\n---/);
    if (fmMatch) {
      const fm = fmMatch[1];
      const nameMatch = fm.match(/^name:\s*(.+)$/m);
      if (nameMatch) name = nameMatch[1].trim();
      const descMatch = fm.match(/^description:\s*(.+)$/m);
      if (descMatch) description = descMatch[1].trim();
    }
    return { name, description };
  } catch {
    return { name: entryName, description: "" };
  }
}

function scanSkillDir(baseDir, depth = 0) {
  const results = [];
  if (!existsSync(baseDir) || depth > 3) return results;
  try {
    const entries = readdirSync(baseDir);
    for (const entry of entries) {
      const full = join(baseDir, entry);
      try {
        const s = statSync(full);
        if (!s.isDirectory()) {
          // Top-level .md skill files (except SKILL.md pattern)
          if (depth === 0 && entry.endsWith(".md") && entry !== "SKILL.md") {
            results.push({
              name: entry.replace(".md", ""),
              description: "Direct skill file",
              path: full,
              source: baseDir,
              type: "file",
            });
          }
          continue;
        }
        // Check for SKILL.md in subdirectory
        const skillMd = join(full, "SKILL.md");
        if (existsSync(skillMd)) {
          const { name, description } = parseSkillMd(skillMd, entry);
          results.push({
            name,
            description,
            path: skillMd,
            dir: full,
            source: baseDir,
            type: "directory",
          });
        } else {
          // Recurse into subdirectories
          results.push(...scanSkillDir(full, depth + 1));
        }
      } catch {}
    }
  } catch {}
  return results;
}

function scanSkills() {
  const skillDirs = findSkillDirs();
  const allSkills = [];
  for (const dir of skillDirs) {
    allSkills.push(...scanSkillDir(dir));
  }
  // 去重 (by name + path)
  const seen = new Set();
  return allSkills.filter(s => {
    const key = s.name + "|" + s.path;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

app.get("/api/skills", (_req, res) => {
  try {
    const skills = scanSkills();
    res.json({ skills, skillDirs: findSkillDirs() });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/skills/search", (req, res) => {
  const query = req.query.q || "";
  if (!query.trim()) {
    return res.json({ results: [] });
  }
  // 使用 npm search 搜索 pi-package 相关包
  // npm search 直接使用关键词匹配（name/description/keywords），不需要特殊语法
  exec(`npm search pi-package ${JSON.stringify(query)} --json`, {
    timeout: 15000,
    maxBuffer: 1024 * 1024,
  }, (err, stdout, stderr) => {
    if (err) {
      // npm search 可能不可用，返回空结果
      console.error("[npm search error]", err.message);
      return res.json({ results: [], error: "npm search failed. You can install skills via command line." });
    }
    try {
      const results = JSON.parse(stdout);
      const skills = results.map(r => ({
        name: r.name,
        description: r.description || "",
        version: r.version || "",
        keywords: r.keywords || [],
        publisher: r.publisher?.username || "",
        date: r.date || "",
      }));
      res.json({ results: skills });
    } catch (e) {
      res.json({ results: [], error: "Failed to parse search results" });
    }
  });
});

app.post("/api/skills/install", (req, res) => {
  const { source } = req.body;
  if (!source) {
    return res.status(400).json({ error: "Missing source" });
  }

  // 使用 pi install 命令安装
  const cmd = `pi install ${JSON.stringify(source)}`;
  exec(cmd, { timeout: 60000, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
    if (err) {
      return res.json({ success: false, error: stderr || err.message });
    }
    // 安装后重新扫描
    const skills = scanSkills();
    res.json({ success: true, output: stdout, skills });
  });
});

app.post("/api/skills/remove", (req, res) => {
  const { source } = req.body;
  if (!source) {
    return res.status(400).json({ error: "Missing source" });
  }

  const cmd = `pi remove ${JSON.stringify(source)}`;
  exec(cmd, { timeout: 60000, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
    if (err) {
      return res.json({ success: false, error: stderr || err.message });
    }
    const skills = scanSkills();
    res.json({ success: true, output: stdout, skills });
  });
});

app.post("/api/skills/load", (req, res) => {
  // 通过 WebSocket 发送加载 skill 的指令给 pi
  const { name } = req.body;
  if (!name) {
    return res.status(400).json({ error: "Missing skill name" });
  }
  // 发送 /skill:name 命令给 pi
  const sent = sendToPi({ type: "prompt", message: `/skill:${name}` });
  res.json({ success: sent });
});

const server = createServer(app);

// ---- WebSocket ----
const wss = new WebSocketServer({ server });

let piProc = null;
let piKilled = false;
let currentModelId = "deepseek-v4-pro";
const wsClients = new Set();

function spawnPi() {
  const piPath = process.env.PI_CODING_AGENT_DIR
    ? join(process.env.PI_CODING_AGENT_DIR, "node_modules", ".bin", "pi")
    : "pi";

  piProc = spawn(piPath, [
    "--mode", "rpc",
    "--no-session",
    "--no-extensions",
    "--no-prompt-templates",
    "--no-context-files",
  ], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env },
    shell: process.platform === "win32",
  });

  piKilled = false;

  let buffer = "";
  piProc.stdout.on("data", (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const line of lines) {
      const trimmed = line.endsWith("\r") ? line.slice(0, -1) : line;
      if (!trimmed) continue;
      try {
        const msg = JSON.parse(trimmed);
        broadcast(msg);
      } catch {}
    }
  });

  piProc.stderr.on("data", (data) => {
    console.error("[pi stderr]", data.toString());
  });

  piProc.on("close", (code) => {
    console.log(`[pi] process exited with code ${code}`);
    piKilled = true;
    broadcast({ type: "pi_closed", code });
    if (wsClients.size > 0) {
      setTimeout(() => {
        if (wsClients.size > 0) spawnPi();
      }, 2000);
    }
  });

  piProc.on("error", (err) => {
    console.error("[pi] spawn error:", err.message);
    piKilled = true;
  });
}

function sendToPi(obj) {
  if (!piProc || piKilled) return false;
  try {
    piProc.stdin.write(JSON.stringify(obj) + "\n");
    return true;
  } catch (e) {
    console.error("[pi] write error:", e.message);
    return false;
  }
}

function broadcast(msg) {
  const data = JSON.stringify(msg);
  for (const ws of wsClients) {
    if (ws.readyState === 1) ws.send(data);
  }
}

wss.on("connection", (ws) => {
  wsClients.add(ws);
  console.log(`[ws] client connected (${wsClients.size} total)`);

  if (!piProc || piKilled) spawnPi();

  ws.on("message", (raw) => {
    let cmd;
    try { cmd = JSON.parse(raw.toString()); } catch { return; }

    switch (cmd.type) {
      case "prompt":
        sendToPi({ type: "prompt", message: cmd.message });
        break;
      case "abort":
        sendToPi({ type: "abort" });
        break;
      case "steer":
        sendToPi({ type: "steer", message: cmd.message });
        break;
      case "extension_ui_response":
        sendToPi(cmd);
        break;
      case "set_model":
        currentModelId = cmd.model;
        console.log(`[ws] model changed: ${cmd.model}`);
        // 通过 RPC 通知 pi 切换模型
        if (piProc && !piKilled) {
          sendToPi({ type: "model", model: cmd.model });
        }
        break;
      case "restart_pi":
        if (piProc && !piKilled) {
          piKilled = true;
          piProc.kill();
        }
        setTimeout(spawnPi, 500);
        break;
    }
  });

  ws.on("close", () => {
    wsClients.delete(ws);
    console.log(`[ws] client disconnected (${wsClients.size} total)`);
    if (wsClients.size === 0 && piProc && !piKilled) {
      piKilled = true;
      piProc.kill();
      piProc = null;
    }
  });
});

const PORT = process.env.PORT || 3456;
spawnPi();
server.listen(PORT, () => {
  console.log(`\n  🚀 pi WebUI 已启动: http://localhost:${PORT}\n`);
});
