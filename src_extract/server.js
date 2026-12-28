/**
 * LoveLive! 同人 2D 在线射击对战 —— 房间码联机服务
 * 权威服务端：60Hz 物理模拟，30Hz 状态广播
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ExcelJS = require('exceljs');
const imageSize = require('image-size');
const { Document, Packer, Paragraph, TextRun, ImageRun, AlignmentType, PageBreak } = require('docx');
const { createClient } = require('@supabase/supabase-js');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const CARDS_DIR = path.join(ROOT, 'cards');
const SUPABASE_URL = process.env.SUPABASE_URL || '';
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const SUPABASE_BUCKET = process.env.SUPABASE_BUCKET || 'reports';
const USE_CLOUD_STORAGE = !!(SUPABASE_URL && SUPABASE_SERVICE_KEY);

// 本地模式需要可写目录；部署环境只读时退回系统临时目录
function localDataDir(name) {
  const preferred = path.join(ROOT, name);
  try {
    fs.mkdirSync(preferred, { recursive: true });
    return preferred;
  } catch (err) {
    const fallback = path.join(os.tmpdir(), name);
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }
}

const REPORTS_DIR = USE_CLOUD_STORAGE ? path.join(ROOT, 'reports') : localDataDir('reports');
const supabase = USE_CLOUD_STORAGE
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  : null;

/* ------------------------------ 静态资源 ------------------------------ */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp'
};

function sendFile(res, filePath, cache) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': cache
    });
    res.end(data);
  });
}

/* ------------------------------ 报批信息收集 ------------------------------ */
let bucketReady = null;

function ensureBucket() {
  if (!USE_CLOUD_STORAGE) return Promise.resolve();
  if (!bucketReady) {
    bucketReady = supabase.storage.createBucket(SUPABASE_BUCKET, { public: false })
      // createBucket 返回 { data, error }，鉴权/服务端错误不会 reject，必须显式判断
      .then(({ error }) => {
        if (!error) return;
        const msg = String(error.message || error);
        if (/already exists|duplicate|409/i.test(msg)) return;
        throw error;
      })
      .catch((err) => {
        // 失败结果不缓存，下一次请求重新尝试，避免一次抖动导致进程内永久失败
        bucketReady = null;
        throw err;
      });
  }
  return bucketReady;
}

// 只输出状态码与原因，不打印密钥
function storageErrorSummary(err) {
  if (!err) return '未知错误';
  const status = Number((err && (err.statusCode || err.status)) || 0);
  const cause = err.originalError && err.originalError.cause;
  const detail = String((err && err.message) || err);
  const code = cause && cause.code ? `（${cause.code}）` : '';
  return (status ? `HTTP ${status} ` : '') + detail + code;
}

function contentTypeOf(ext) {
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  return 'image/jpeg';
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// 上传失败时退避重试一次，网络抖动或存储短暂 5xx 不再直接判定为保存失败
async function uploadCloudFile(filePath, buffer, contentType) {
  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (attempt > 1) await wait(600);
    const { error } = await supabase.storage
      .from(SUPABASE_BUCKET)
      .upload(filePath, buffer, { contentType, upsert: true });
    if (!error) return;
    lastError = error;
    console.error(`[存储] 上传失败（第 ${attempt} 次）${filePath}：${storageErrorSummary(error)}`);
  }
  throw lastError;
}

const REPORT_BODY_LIMIT = 24 * 1024 * 1024;
const REPORT_IMAGE_LIMIT = 6 * 1024 * 1024;
const REPORT_MAX_ACTORS = 20;
const ADMIN_KEY = process.env.ADMIN_KEY || 'lovelive2026';
const FORM_CODE = process.env.FORM_CODE || 'lovelive';
const STAGE_CODE = process.env.STAGE_CODE || 'stage2026';
const GENDER_OPTIONS = ['男', '女'];
const ID_TYPE_OPTIONS = ['居民身份证', '护照', '其他'];

/* ------------------------------ 多项目配置 ------------------------------ */
// 项目配置保存在存储桶的 config/projects.json，可由总后台在线维护；
// 未配置时退回环境变量 PROJECTS，再退回由 FORM_CODE/STAGE_CODE/ADMIN_KEY 生成的内置项目。
const PROJECT_CONFIG_PATH = 'config/projects.json';
const PROJECT_CONFIG_LOCAL = path.join(localDataDir('config'), 'projects.json');
const PROJECTS_ENV_RAW = process.env.PROJECTS || '';
const PROJECT_CACHE_MS = 60 * 1000;
let projectCache = null;
let projectCacheAt = 0;

function defaultProjects() {
  return [{
    id: 'lovelive',
    name: process.env.PROJECT_NAME || 'LoveLive! 同人活动',
    formCode: FORM_CODE,
    stageCode: STAGE_CODE,
    adminKey: ADMIN_KEY
  }];
}

function normalizeProject(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const project = {
    id: clipText(raw.id, 30),
    name: clipText(raw.name, 40),
    formCode: clipText(raw.formCode, 30),
    stageCode: clipText(raw.stageCode, 30),
    adminKey: clipText(raw.adminKey, 60)
  };
  if (!project.id || !project.name || !project.formCode || !project.stageCode || !project.adminKey) return null;
  return project;
}

function validateProjects(list) {
  if (!Array.isArray(list) || !list.length) return { error: '至少需要保留一个项目' };
  const projects = [];
  const ids = new Set();
  const keys = new Set();
  const codeOwners = new Map();

  for (let i = 0; i < list.length; i++) {
    const label = `第 ${i + 1} 个项目`;
    const project = normalizeProject(list[i]);
    if (!project) return { error: `${label}：项目名称、项目 ID、报批暗号、舞台证暗号、后台口令都不能为空` };
    if (!/^[A-Za-z0-9_-]+$/.test(project.id)) return { error: `${label}：项目 ID 只能包含字母、数字、下划线或短横线` };
    if (ids.has(project.id)) return { error: `${label}：项目 ID 与已有项目重复` };
    if (keys.has(project.adminKey)) return { error: `${label}：后台口令与已有项目重复` };

    const codes = [
      { code: project.formCode, label: '报批暗号' },
      { code: project.stageCode, label: '舞台证暗号' }
    ];
    for (const item of codes) {
      const owner = codeOwners.get(item.code);
      if (owner && owner !== project.id) return { error: `${label}：${item.label}「${item.code}」已被其他项目使用` };
      codeOwners.set(item.code, project.id);
    }

    ids.add(project.id);
    keys.add(project.adminKey);
    projects.push(project);
  }

  return { projects };
}

async function readProjectsConfig() {
  let raw = null;
  if (USE_CLOUD_STORAGE) {
    try {
      await ensureBucket();
      const { data: blob, error } = await supabase.storage
        .from(SUPABASE_BUCKET)
        .download(PROJECT_CONFIG_PATH);
      if (!error && blob) raw = JSON.parse(await blob.text());
    } catch (err) {
      raw = null;
    }
  } else {
    try {
      raw = JSON.parse(await fs.promises.readFile(PROJECT_CONFIG_LOCAL, 'utf8'));
    } catch (err) {
      raw = null;
    }
  }

  if (!raw && PROJECTS_ENV_RAW) {
    try {
      raw = JSON.parse(PROJECTS_ENV_RAW);
    } catch (err) {
      console.error('[项目] 环境变量 PROJECTS 解析失败，已忽略');
    }
  }

  const rawList = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.projects) ? raw.projects : []);
  const projects = rawList.map(normalizeProject).filter(Boolean);
  return projects.length ? projects : defaultProjects();
}

async function getProjects(force) {
  if (!force && projectCache && Date.now() - projectCacheAt < PROJECT_CACHE_MS) return projectCache;
  const projects = await readProjectsConfig();
  projectCache = projects;
  projectCacheAt = Date.now();
  return projects;
}

async function saveProjects(projects) {
  const payload = JSON.stringify({ projects }, null, 2);
  if (USE_CLOUD_STORAGE) {
    await ensureBucket();
    await uploadCloudFile(PROJECT_CONFIG_PATH, Buffer.from(payload, 'utf8'), 'application/json');
  } else {
    await fs.promises.mkdir(path.dirname(PROJECT_CONFIG_LOCAL), { recursive: true });
    await fs.promises.writeFile(PROJECT_CONFIG_LOCAL, payload);
  }
  projectCache = projects;
  projectCacheAt = Date.now();
}

async function resolveProjectByCode(code, scope) {
  if (!code) return null;
  const projects = await getProjects();
  return projects.find((p) => (scope === 'stage' ? p.stageCode : p.formCode) === code) || null;
}

// 总后台（ADMIN_KEY）可看全部项目；项目口令只能看对应项目
async function resolveAdmin(req) {
  const key = req.headers['x-admin-key'];
  if (typeof key !== 'string' || !key) return null;
  if (key === ADMIN_KEY) return { master: true };
  const projects = await getProjects();
  const project = projects.find((p) => p.adminKey === key) || null;
  return project ? { master: false, project } : null;
}

async function requireAdmin(req, res, options) {
  let admin = null;
  try {
    admin = await resolveAdmin(req);
  } catch (err) {
    console.error('[后台] 读取项目配置失败', err);
    jsonReply(res, 500, { ok: false, msg: '读取项目配置失败' });
    return null;
  }
  if (!admin) {
    jsonReply(res, 401, { ok: false, msg: '后台口令错误' });
    return null;
  }
  if (options && options.master && !admin.master) {
    jsonReply(res, 403, { ok: false, msg: '仅总后台可以管理项目' });
    return null;
  }
  return admin;
}

// 历史数据没有 projectId，默认归属第一个项目
function projectIdOf(info, projects) {
  if (info && info.projectId) return info.projectId;
  return projects && projects[0] ? projects[0].id : 'default';
}

function projectQueryOf(req) {
  try {
    return String(new URL(req.url, 'http://localhost').searchParams.get('project') || '');
  } catch (err) {
    return '';
  }
}

function jsonReply(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

function readJsonBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let done = false;
    const chunks = [];
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > limit) {
        done = true;
        reject(new Error('TOO_LARGE'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (e) {
        reject(new Error('BAD_JSON'));
      }
    });
    req.on('error', (err) => {
      if (done) return;
      done = true;
      reject(err);
    });
  });
}

function parseImageDataUrl(value) {
  if (typeof value !== 'string') return null;
  const m = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=]+)$/.exec(value);
  if (!m) return null;
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length) return null;
  const ext = m[1] === 'png' ? 'png' : m[1] === 'webp' ? 'webp' : 'jpg';
  return { ext, buf };
}

function receiptStamp(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function clipText(value, max) {
  return String(value == null ? '' : value).replace(/[\u0000-\u001f]/g, '').trim().slice(0, max);
}

function isDateString(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value + 'T00:00:00');
  return !Number.isNaN(d.getTime());
}

async function handleReport(req, res) {
  try {
    const body = await readJsonBody(req, REPORT_BODY_LIMIT);
    const song = clipText(body.song, 60);
    const rawActors = Array.isArray(body.actors) ? body.actors : [];

    const project = await resolveProjectByCode(clipText(body.code, 30), 'report');
    if (!project) {
      return jsonReply(res, 403, { ok: false, msg: '填写暗号不正确，请查看群内公告' });
    }
    if (!song) {
      return jsonReply(res, 400, { ok: false, msg: '请填写歌曲名称' });
    }
    if (!rawActors.length) {
      return jsonReply(res, 400, { ok: false, msg: '请至少登记一位演员' });
    }
    if (rawActors.length > REPORT_MAX_ACTORS) {
      return jsonReply(res, 400, { ok: false, msg: `单次最多登记 ${REPORT_MAX_ACTORS} 位演员` });
    }

    const actors = [];
    for (let i = 0; i < rawActors.length; i++) {
      const raw = rawActors[i] || {};
      const label = `第 ${i + 1} 位演员`;
      const name = clipText(raw.name, 30);
      const role = '演员';
      const gender = clipText(raw.gender, 2);
      const idType = clipText(raw.idType, 10);
      const idNumber = clipText(raw.idNumber, 30).toUpperCase();
      const birthDate = clipText(raw.birthDate, 10);
      const validStart = clipText(raw.validStart, 10);
      const validEnd = clipText(raw.validEnd, 10);
      const front = parseImageDataUrl(raw.front);
      const back = parseImageDataUrl(raw.back);

      if (!name) return jsonReply(res, 400, { ok: false, msg: `${label}：请填写姓名` });
      if (!GENDER_OPTIONS.includes(gender)) return jsonReply(res, 400, { ok: false, msg: `${label}：请选择性别` });
      if (!ID_TYPE_OPTIONS.includes(idType)) return jsonReply(res, 400, { ok: false, msg: `${label}：请选择证件类型` });
      if (!idNumber) return jsonReply(res, 400, { ok: false, msg: `${label}：请填写证件号` });
      if (idType === '居民身份证' && !/^\d{17}[\dX]$/.test(idNumber)) {
        return jsonReply(res, 400, { ok: false, msg: `${label}：身份证号应为 18 位` });
      }
      if (!isDateString(birthDate)) return jsonReply(res, 400, { ok: false, msg: `${label}：请填写正确的出生日期` });
      if (!isDateString(validStart)) return jsonReply(res, 400, { ok: false, msg: `${label}：请填写有效期开始日期` });
      if (!isDateString(validEnd)) return jsonReply(res, 400, { ok: false, msg: `${label}：请填写有效期截止日期` });
      if (validEnd < validStart) return jsonReply(res, 400, { ok: false, msg: `${label}：有效期截止日期不能早于开始日期` });
      if (!front || !back) return jsonReply(res, 400, { ok: false, msg: `${label}：请上传身份证正反面照片` });
      if (front.buf.length > REPORT_IMAGE_LIMIT || back.buf.length > REPORT_IMAGE_LIMIT) {
        return jsonReply(res, 400, { ok: false, msg: `${label}：单张照片不能超过 6MB` });
      }

      actors.push({ name, role, gender, idType, idNumber, birthDate, validStart, validEnd, front, back });
    }

    const now = new Date();
    const receipt = `R${receiptStamp(now)}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const dir = path.join(REPORTS_DIR, receipt);
    if (!USE_CLOUD_STORAGE) {
      await fs.promises.mkdir(dir, { recursive: true });
    } else {
      await ensureBucket();
    }

    const savedActors = [];
    for (let i = 0; i < actors.length; i++) {
      const actor = actors[i];
      const n = i + 1;
      const frontName = `actor-${n}-front.${actor.front.ext}`;
      const backName = `actor-${n}-back.${actor.back.ext}`;
      if (USE_CLOUD_STORAGE) {
        await uploadCloudFile(`${receipt}/${frontName}`, actor.front.buf, contentTypeOf(actor.front.ext));
        await uploadCloudFile(`${receipt}/${backName}`, actor.back.buf, contentTypeOf(actor.back.ext));
      } else {
        await fs.promises.writeFile(path.join(dir, frontName), actor.front.buf);
        await fs.promises.writeFile(path.join(dir, backName), actor.back.buf);
      }
      savedActors.push({
        name: actor.name,
        role: actor.role,
        gender: actor.gender,
        idType: actor.idType,
        idNumber: actor.idNumber,
        birthDate: actor.birthDate,
        validStart: actor.validStart,
        validEnd: actor.validEnd,
        files: { front: frontName, back: backName }
      });
    }

    const info = {
      receipt,
      song,
      submittedAt: now.toISOString(),
      projectId: project.id,
      projectName: project.name,
      actors: savedActors
    };
    const infoJson = JSON.stringify(info, null, 2);
    if (USE_CLOUD_STORAGE) {
      await uploadCloudFile(`${receipt}/info.json`, Buffer.from(infoJson, 'utf8'), 'application/json');
    } else {
      await fs.promises.writeFile(path.join(dir, 'info.json'), infoJson);
      await fs.promises.appendFile(
        path.join(REPORTS_DIR, 'index.jsonl'),
        JSON.stringify({ receipt, song, submittedAt: info.submittedAt, actorCount: savedActors.length }) + '\n'
      );
    }

    console.log(`[报批] 收到登记 ${receipt}｜${song}｜${savedActors.length} 位演员`);
    jsonReply(res, 200, { ok: true, receipt });
  } catch (err) {
    if (err.message === 'TOO_LARGE') {
      return jsonReply(res, 413, { ok: false, msg: '提交内容过大，请压缩照片后重试' });
    }
    if (err.message === 'BAD_JSON') {
      return jsonReply(res, 400, { ok: false, msg: '提交格式有误，请刷新页面后重试' });
    }
    console.error('[报批] 保存失败', err);
    jsonReply(res, 500, { ok: false, msg: '服务器保存失败，请稍后重试' });
  }
}

/* ------------------------------ 主办方后台 ------------------------------ */
function normalizeReport(info) {
  if (!Array.isArray(info.actors)) {
    info.actors = info.name
      ? [{ name: info.name, role: '演员', gender: '', idType: '居民身份证', idNumber: '', birthDate: '', validStart: '', validEnd: '' }]
      : [];
  }
  return info;
}

async function loadCloudReports() {
  await ensureBucket();
  const { data: entries, error } = await supabase.storage
    .from(SUPABASE_BUCKET)
    .list('', { limit: 1000 });
  if (error) throw error;

  const folders = (entries || []).filter((entry) => !entry.id && entry.name !== STAGE_CLOUD_PREFIX && entry.name !== 'config');
  const reports = [];
  await Promise.all(folders.map(async (folder) => {
    try {
      const { data: blob, error: downloadError } = await supabase.storage
        .from(SUPABASE_BUCKET)
        .download(`${folder.name}/info.json`);
      if (downloadError || !blob) return;
      reports.push(normalizeReport(JSON.parse(await blob.text())));
    } catch (err) {
      // 跳过不完整的登记记录
    }
  }));
  reports.sort((a, b) => new Date(b.submittedAt || 0) - new Date(a.submittedAt || 0));
  return reports;
}

async function loadReports() {
  if (USE_CLOUD_STORAGE) return loadCloudReports();
  const entries = await fs.promises.readdir(REPORTS_DIR, { withFileTypes: true });
  const reports = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      const raw = await fs.promises.readFile(path.join(REPORTS_DIR, entry.name, 'info.json'), 'utf8');
      reports.push(normalizeReport(JSON.parse(raw)));
    } catch (err) {
      // 跳过不完整的登记记录
    }
  }
  reports.sort((a, b) => new Date(b.submittedAt || 0) - new Date(a.submittedAt || 0));
  return reports;
}

function publicReport(info) {
  return {
    receipt: info.receipt,
    song: info.song,
    submittedAt: info.submittedAt,
    actors: (info.actors || []).map((a) => ({
      name: a.name,
      role: '演员',
      gender: a.gender,
      idType: a.idType,
      idNumber: a.idNumber,
      birthDate: a.birthDate,
      validStart: a.validStart || '',
      validEnd: a.validEnd || '',
      validPeriod: a.validPeriod || ''
    }))
  };
}

const ROSTER_HEADERS = ['序号', '名字', '职务', '性别', '证件类型', '证件号', '出生日期', '身份证件有效期', '歌曲名称'];
const ROSTER_BORDER_COLOR = { argb: 'FF000000' };
const ROSTER_THIN = { style: 'thin', color: ROSTER_BORDER_COLOR };

function dotDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value.replace(/-/g, '.') : '';
}

function actorValidity(actor) {
  if (actor.validStart && actor.validEnd) {
    return `${dotDate(actor.validStart)}-${dotDate(actor.validEnd)}`;
  }
  return actor.validPeriod || '';
}

async function buildRosterBuffer(source) {
  const reports = (source || []).slice().sort(
    (a, b) => new Date(a.submittedAt || 0) - new Date(b.submittedAt || 0)
  );

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1', {
    views: [{ state: 'normal', zoomScale: 120 }],
    pageSetup: {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      horizontalCentered: true
    }
  });

  ws.columns = [
    { width: 5.25 },
    { width: 22.9 },
    { width: 9.88 },
    { width: 5.25 },
    { width: 12.71 },
    { width: 24.2 },
    { width: 13.85 },
    { width: 28.15 },
    { width: 22 }
  ];

  const lastCol = ROSTER_HEADERS.length;
  ws.mergeCells(1, 1, 1, lastCol);
  const title = ws.getCell(1, 1);
  title.value = '参演演员名单';
  title.font = { name: '黑体', size: 18, color: { argb: 'FF000000' } };
  title.alignment = { horizontal: 'center', vertical: 'middle' };
  title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
  ws.getRow(1).height = 26;

  const headerRow = ws.getRow(2);
  headerRow.height = 31;
  ROSTER_HEADERS.forEach((text, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = text;
    cell.font = { name: '宋体', size: 12, color: { argb: 'FF000000' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
    cell.numFmt = '@';
  });

  let rowNo = 3;
  let seq = 1;
  for (const report of reports) {
    for (const actor of report.actors) {
      const row = ws.getRow(rowNo);
      row.height = 16.5;
      const values = [
        seq,
        actor.name || '',
        actor.role || '演员',
        actor.gender || '',
        actor.idType || '居民身份证',
        actor.idNumber || '',
        actor.birthDate || '',
        actorValidity(actor),
        report.song || ''
      ];
      values.forEach((value, i) => {
        const cell = row.getCell(i + 1);
        cell.value = value;
        cell.font = { name: '宋体', size: 12, color: { argb: 'FF000000' } };
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
        cell.numFmt = '@';
      });
      rowNo++;
      seq++;
    }
  }

  const lastRow = Math.max(2, rowNo - 1);
  for (let r = 1; r <= lastRow; r++) {
    for (let c = 1; c <= lastCol; c++) {
      ws.getCell(r, c).border = {
        left: ROSTER_THIN,
        right: ROSTER_THIN,
        top: ROSTER_THIN,
        bottom: ROSTER_THIN
      };
    }
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}

/* ------------------------------ 证件照片 Word 导出 ------------------------------ */
function photoPlaceholder(text) {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 120, after: 240 },
    children: [new TextRun({ text: text, size: 22, color: '999999', font: '微软雅黑' })]
  });
}

async function readReportFile(report, fileName) {
  const safeName = path.basename(fileName);
  if (USE_CLOUD_STORAGE) {
    const { data: blob, error } = await supabase.storage
      .from(SUPABASE_BUCKET)
      .download(`${report.receipt}/${safeName}`);
    if (error || !blob) throw error || new Error('PHOTO_MISSING');
    return Buffer.from(await blob.arrayBuffer());
  }
  return fs.promises.readFile(path.join(REPORTS_DIR, path.basename(report.receipt || ''), safeName));
}

async function buildPhotoParagraph(report, fileName, label) {
  if (!fileName) return photoPlaceholder('未上传' + label);
  try {
    const buffer = await readReportFile(report, fileName);
    const dim = imageSize(buffer);
    const type = dim.type === 'jpeg' ? 'jpg' : dim.type;
    if (!['jpg', 'png', 'gif', 'bmp'].includes(type) || !dim.width || !dim.height) {
      return photoPlaceholder('照片格式不支持导出，请在服务器文件夹中查看');
    }
    const scale = Math.min(520 / dim.width, 360 / dim.height);
    return new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new ImageRun({
        type: type,
        data: buffer,
        transformation: {
          width: Math.max(1, Math.round(dim.width * scale)),
          height: Math.max(1, Math.round(dim.height * scale))
        }
      })]
    });
  } catch (err) {
    return photoPlaceholder('照片文件缺失');
  }
}

async function buildPhotoDocBuffer(source) {
  const reports = (source || []).slice().sort(
    (a, b) => new Date(a.submittedAt || 0) - new Date(b.submittedAt || 0)
  );
  const children = [];
  let pageIndex = 0;

  for (const report of reports) {
    for (const actor of report.actors) {
      pageIndex++;
      if (pageIndex > 1) {
        children.push(new Paragraph({ children: [new PageBreak()] }));
      }

      children.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 80 },
        children: [new TextRun({ text: actor.name || '未填写姓名', bold: true, size: 36, font: '微软雅黑' })]
      }));
      children.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 220 },
        children: [new TextRun({ text: '参演歌曲：' + (report.song || '—'), size: 22, color: '666666', font: '微软雅黑' })]
      }));

      const sides = [
        { file: actor.files && actor.files.front, label: '身份证人像面' },
        { file: actor.files && actor.files.back, label: '身份证国徽面' }
      ];
      for (const side of sides) {
        children.push(new Paragraph({
          spacing: { before: 160, after: 80 },
          children: [new TextRun({ text: side.label, bold: true, size: 24, font: '微软雅黑' })]
        }));
        children.push(await buildPhotoParagraph(report, side.file, side.label));
      }
    }
  }

  if (!children.length) {
    children.push(new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 400 },
      children: [new TextRun({ text: '暂无登记记录', size: 24, color: '999999', font: '微软雅黑' })]
    }));
  }

  const doc = new Document({
    styles: { default: { document: { run: { font: '微软雅黑', size: 22 } } } },
    sections: [{
      properties: { page: { margin: { top: 1000, right: 1000, bottom: 1000, left: 1000 } } },
      children: children
    }]
  });

  return Buffer.from(await Packer.toBuffer(doc));
}

/* ------------------------------ 舞台证信息收集 ------------------------------ */
const { ZipArchive } = require('archiver');

const STAGE_LOCAL_DIR = USE_CLOUD_STORAGE ? path.join(ROOT, 'stage-reports') : localDataDir('stage-reports');
const STAGE_CLOUD_PREFIX = 'stage';
const STAGE_BODY_LIMIT = 12 * 1024 * 1024;
const STAGE_RECEIPT_RE = /^S\d{14}-[A-Z0-9]{4}$/;

async function handleStageReport(req, res) {
  try {
    const body = await readJsonBody(req, STAGE_BODY_LIMIT);
    const project = await resolveProjectByCode(clipText(body.code, 30), 'stage');
    if (!project) {
      return jsonReply(res, 403, { ok: false, msg: '填写暗号不正确，请查看群内公告' });
    }

    const cn = clipText(body.cn, 30);
    const program = clipText(body.program, 60);
    const character = clipText(body.character, 60);
    const photo = parseImageDataUrl(body.photo);

    if (!cn) return jsonReply(res, 400, { ok: false, msg: '请填写 CN' });
    if (!program) return jsonReply(res, 400, { ok: false, msg: '请填写节目名称' });
    if (!character) return jsonReply(res, 400, { ok: false, msg: '请填写要出的角色' });
    if (!photo) return jsonReply(res, 400, { ok: false, msg: '请上传角色立绘或舞台证图片' });
    if (photo.buf.length > REPORT_IMAGE_LIMIT) {
      return jsonReply(res, 400, { ok: false, msg: '图片不能超过 6MB' });
    }

    const now = new Date();
    const receipt = `S${receiptStamp(now)}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const fileName = `photo.${photo.ext}`;

    if (USE_CLOUD_STORAGE) {
      await ensureBucket();
      await uploadCloudFile(`${STAGE_CLOUD_PREFIX}/${receipt}/${fileName}`, photo.buf, contentTypeOf(photo.ext));
    } else {
      const dir = path.join(STAGE_LOCAL_DIR, receipt);
      await fs.promises.mkdir(dir, { recursive: true });
      await fs.promises.writeFile(path.join(dir, fileName), photo.buf);
    }

    const info = {
      receipt,
      cn,
      program,
      character,
      submittedAt: now.toISOString(),
      projectId: project.id,
      projectName: project.name,
      files: { photo: fileName }
    };
    const infoJson = JSON.stringify(info, null, 2);
    if (USE_CLOUD_STORAGE) {
      await uploadCloudFile(`${STAGE_CLOUD_PREFIX}/${receipt}/info.json`, Buffer.from(infoJson, 'utf8'), 'application/json');
    } else {
      await fs.promises.writeFile(path.join(STAGE_LOCAL_DIR, receipt, 'info.json'), infoJson);
    }

    console.log(`[舞台证] 收到登记 ${receipt}｜${program}｜${cn} - ${character}`);
    jsonReply(res, 200, { ok: true, receipt });
  } catch (err) {
    if (err.message === 'TOO_LARGE') {
      return jsonReply(res, 413, { ok: false, msg: '提交内容过大，请压缩图片后重试' });
    }
    if (err.message === 'BAD_JSON') {
      return jsonReply(res, 400, { ok: false, msg: '提交格式有误，请刷新页面后重试' });
    }
    console.error('[舞台证] 保存失败', err);
    jsonReply(res, 500, { ok: false, msg: '服务器保存失败，请稍后重试' });
  }
}

async function loadStageReports() {
  const reports = [];
  if (USE_CLOUD_STORAGE) {
    await ensureBucket();
    const { data: entries, error } = await supabase.storage
      .from(SUPABASE_BUCKET)
      .list(STAGE_CLOUD_PREFIX, { limit: 1000 });
    if (error) throw error;
    const folders = (entries || []).filter((entry) => !entry.id);
    await Promise.all(folders.map(async (folder) => {
      try {
        const { data: blob, error: downloadError } = await supabase.storage
          .from(SUPABASE_BUCKET)
          .download(`${STAGE_CLOUD_PREFIX}/${folder.name}/info.json`);
        if (downloadError || !blob) return;
        reports.push(JSON.parse(await blob.text()));
      } catch (err) {
        // 跳过不完整的登记记录
      }
    }));
  } else {
    let entries = [];
    try {
      entries = await fs.promises.readdir(STAGE_LOCAL_DIR, { withFileTypes: true });
    } catch (err) {
      entries = [];
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      try {
        const raw = await fs.promises.readFile(path.join(STAGE_LOCAL_DIR, entry.name, 'info.json'), 'utf8');
        reports.push(JSON.parse(raw));
      } catch (err) {
        // 跳过不完整的登记记录
      }
    }
  }
  reports.sort((a, b) => new Date(b.submittedAt || 0) - new Date(a.submittedAt || 0));
  return reports;
}

async function scopedReportList(admin, projectQuery) {
  const projects = await getProjects();
  const all = await loadReports();
  let list = all;
  if (!admin.master) {
    list = all.filter((item) => projectIdOf(item, projects) === admin.project.id);
  } else if (projectQuery) {
    list = all.filter((item) => projectIdOf(item, projects) === projectQuery);
  }
  return { list, projects };
}

async function scopedStageList(admin, projectQuery) {
  const projects = await getProjects();
  const all = await loadStageReports();
  let list = all;
  if (!admin.master) {
    list = all.filter((item) => projectIdOf(item, projects) === admin.project.id);
  } else if (projectQuery) {
    list = all.filter((item) => projectIdOf(item, projects) === projectQuery);
  }
  return { list, projects };
}

async function readStageInfo(receipt) {
  if (!STAGE_RECEIPT_RE.test(receipt || '')) return null;
  try {
    if (USE_CLOUD_STORAGE) {
      const { data: blob, error } = await supabase.storage
        .from(SUPABASE_BUCKET)
        .download(`${STAGE_CLOUD_PREFIX}/${receipt}/info.json`);
      if (error || !blob) return null;
      return JSON.parse(await blob.text());
    }
    return JSON.parse(await fs.promises.readFile(path.join(STAGE_LOCAL_DIR, receipt, 'info.json'), 'utf8'));
  } catch (err) {
    return null;
  }
}

async function readStagePhoto(report, fileName) {
  const safeName = path.basename(fileName || '');
  if (!STAGE_RECEIPT_RE.test(report.receipt || '')) throw new Error('BAD_RECEIPT');
  if (USE_CLOUD_STORAGE) {
    const { data: blob, error } = await supabase.storage
      .from(SUPABASE_BUCKET)
      .download(`${STAGE_CLOUD_PREFIX}/${report.receipt}/${safeName}`);
    if (error || !blob) throw error || new Error('PHOTO_MISSING');
    return Buffer.from(await blob.arrayBuffer());
  }
  return fs.promises.readFile(path.join(STAGE_LOCAL_DIR, report.receipt, safeName));
}

async function serveStagePhoto(req, res, admin, projects) {
  let params;
  try {
    params = new URL(req.url, 'http://localhost').searchParams;
  } catch (e) {
    return jsonReply(res, 400, { ok: false, msg: '请求有误' });
  }
  const receipt = String(params.get('receipt') || '');
  const file = String(params.get('file') || '');
  if (!STAGE_RECEIPT_RE.test(receipt) || !/^[A-Za-z0-9._-]+$/.test(file)) {
    return jsonReply(res, 400, { ok: false, msg: '参数有误' });
  }
  if (!admin.master) {
    const info = await readStageInfo(receipt);
    if (!info || projectIdOf(info, projects) !== admin.project.id) {
      jsonReply(res, 404, { ok: false, msg: '图片不存在' });
      return;
    }
  }
  try {
    const buf = await readStagePhoto({ receipt }, file);
    res.writeHead(200, {
      'Content-Type': contentTypeOf(path.extname(file).slice(1).toLowerCase()),
      'Content-Length': buf.length,
      'Cache-Control': 'private, max-age=300'
    });
    res.end(buf);
  } catch (err) {
    jsonReply(res, 404, { ok: false, msg: '图片不存在' });
  }
}

function escapeCsv(value) {
  const text = String(value == null ? '' : value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

async function exportStagePhotos(res, source) {
  const reports = source || [];
  const archive = new ZipArchive({ zlib: { level: 6 } });
  archive.on('error', (err) => {
    console.error('[舞台证] 打包失败', err);
    res.destroy(err);
  });

  const date = new Date().toISOString().slice(0, 10);
  res.writeHead(200, {
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename="stage-photos.zip"; filename*=UTF-8''${encodeURIComponent(`舞台证素材_${date}.zip`)}`,
    'Cache-Control': 'no-store'
  });
  archive.pipe(res);

  const used = new Set();
  for (const report of reports) {
    try {
      const buf = await readStagePhoto(report, report.files && report.files.photo);
      const ext = path.extname((report.files && report.files.photo) || '').slice(1).toLowerCase() || 'jpg';
      const base = `${report.cn || '未填写CN'}-${report.character || '未填写角色'}`
        .replace(/[\\/:*?"<>|\s]+/g, '_')
        .slice(0, 60);
      let name = `${base}.${ext}`;
      let i = 2;
      while (used.has(name)) name = `${base}(${i++}).${ext}`;
      used.add(name);
      archive.append(buf, { name });
    } catch (err) {
      // 缺失的图片跳过
    }
  }

  const lines = ['CN,节目名称,角色,提交时间,收据编号'];
  for (const report of reports) {
    lines.push([
      escapeCsv(report.cn),
      escapeCsv(report.program),
      escapeCsv(report.character),
      escapeCsv(report.submittedAt || ''),
      escapeCsv(report.receipt)
    ].join(','));
  }
  archive.append(Buffer.from('\ufeff' + lines.join('\r\n'), 'utf8'), { name: '舞台证信息汇总.csv' });

  await archive.finalize();
}

function guardAdmin(req, res, options, handler) {
  requireAdmin(req, res, options)
    .then((admin) => (admin ? handler(admin) : undefined))
    .catch((err) => {
      console.error('[后台] 请求处理失败', err);
      if (!res.headersSent) jsonReply(res, 500, { ok: false, msg: '服务器处理失败，请稍后重试' });
      else res.destroy(err);
    });
}

const server = http.createServer((req, res) => {
  let pathname = '/';
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch (e) {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }

  if (req.method === 'POST' && pathname === '/api/verify-code') {
    readJsonBody(req, 4096)
      .then(async (body) => {
        const scope = body.scope === 'stage' ? 'stage' : 'report';
        const project = await resolveProjectByCode(clipText(body.code, 30), scope);
        if (!project) {
          jsonReply(res, 403, { ok: false, msg: '填写暗号不正确，请查看群内公告' });
          return;
        }
        jsonReply(res, 200, { ok: true, project: { id: project.id, name: project.name } });
      })
      .catch(() => jsonReply(res, 400, { ok: false, msg: '请求格式有误' }));
    return;
  }

  if (req.method === 'POST' && pathname === '/api/report') {
    handleReport(req, res);
    return;
  }

  if (req.method === 'POST' && pathname === '/api/stage') {
    handleStageReport(req, res);
    return;
  }

  if (req.method === 'GET' && pathname === '/api/admin/stage') {
    guardAdmin(req, res, null, async (admin) => {
      const { list, projects } = await scopedStageList(admin, projectQueryOf(req));
      const reports = list.map((info) => {
        const projectId = projectIdOf(info, projects);
        const project = projects.find((p) => p.id === projectId);
        return {
          receipt: info.receipt,
          cn: info.cn,
          program: info.program,
          character: info.character,
          submittedAt: info.submittedAt,
          files: info.files || {},
          projectId,
          projectName: info.projectName || (project ? project.name : '')
        };
      });
      jsonReply(res, 200, { ok: true, reports });
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/admin/stage/photo') {
    guardAdmin(req, res, null, async (admin) => {
      await serveStagePhoto(req, res, admin, await getProjects());
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/admin/stage/export') {
    guardAdmin(req, res, null, async (admin) => {
      const { list } = await scopedStageList(admin, projectQueryOf(req));
      await exportStagePhotos(res, list);
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/admin/reports') {
    guardAdmin(req, res, null, async (admin) => {
      const { list, projects } = await scopedReportList(admin, projectQueryOf(req));
      const reports = list.map((info) => {
        const projectId = projectIdOf(info, projects);
        const project = projects.find((p) => p.id === projectId);
        const data = publicReport(info);
        data.projectId = projectId;
        data.projectName = info.projectName || (project ? project.name : '');
        return data;
      });
      jsonReply(res, 200, {
        ok: true,
        master: admin.master,
        currentProject: admin.master ? null : { id: admin.project.id, name: admin.project.name },
        projects: admin.master
          ? projects
          : projects.filter((p) => p.id === admin.project.id).map((p) => ({ id: p.id, name: p.name })),
        reports
      });
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/admin/export') {
    guardAdmin(req, res, null, async (admin) => {
      const { list } = await scopedReportList(admin, projectQueryOf(req));
      const buf = await buildRosterBuffer(list);
      const date = new Date().toISOString().slice(0, 10);
      const fileName = `参演演员名单_${date}.xlsx`;
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="roster.xlsx"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        'Content-Length': buf.length,
        'Cache-Control': 'no-store'
      });
      res.end(buf);
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/admin/export-photos') {
    guardAdmin(req, res, null, async (admin) => {
      const { list } = await scopedReportList(admin, projectQueryOf(req));
      const buf = await buildPhotoDocBuffer(list);
      const date = new Date().toISOString().slice(0, 10);
      const fileName = `身份证照片_${date}.docx`;
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="id-photos.docx"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        'Content-Length': buf.length,
        'Cache-Control': 'no-store'
      });
      res.end(buf);
    });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/admin/projects') {
    guardAdmin(req, res, { master: true }, async () => {
      let body;
      try {
        body = await readJsonBody(req, 1024 * 1024);
      } catch (err) {
        jsonReply(res, 400, { ok: false, msg: '请求格式有误' });
        return;
      }
      const result = validateProjects(body.projects);
      if (result.error) {
        jsonReply(res, 400, { ok: false, msg: result.error });
        return;
      }
      await saveProjects(result.projects);
      jsonReply(res, 200, { ok: true, projects: result.projects });
    });
    return;
  }

  if (pathname === '/report') pathname = '/report.html';
  if (pathname === '/stage') pathname = '/stage.html';
  if (pathname === '/admin') pathname = '/admin.html';

  if (pathname.startsWith('/cards/')) {
    const name = path.basename(pathname);
    const file = path.join(CARDS_DIR, name);
    if (!file.startsWith(CARDS_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    sendFile(res, file, 'public, max-age=86400');
    return;
  }

  if (pathname === '/') {
    res.writeHead(302, { Location: '/report' });
    res.end();
    return;
  }
  const file = path.join(PUBLIC_DIR, pathname);
  if (!file.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  sendFile(res, file, 'no-cache');
});

function storageHost() {
  try {
    return new URL(SUPABASE_URL).host;
  } catch (err) {
    return SUPABASE_URL || '未配置';
  }
}

// 启动自检：确认云端存储是否真的可写，并给出可执行的排查方向（不打印任何密钥）
async function storageSelfCheck() {
  if (!USE_CLOUD_STORAGE) {
    console.log('  ➜ 存储自检:  本地目录模式（未配置 SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY）');
    return;
  }
  try {
    await ensureBucket();
    const { error } = await supabase.storage.from(SUPABASE_BUCKET).list('', { limit: 1 });
    if (error) throw error;
    console.log(`  ➜ 存储自检:  云端存储可用（${storageHost()} / 桶 ${SUPABASE_BUCKET}）`);
  } catch (err) {
    const status = Number((err && (err.statusCode || err.status)) || 0);
    console.error(`  ➜ 存储自检:  云端存储不可用 —— ${storageErrorSummary(err)}`);
    console.error(`     地址: ${storageHost()} / 桶 ${SUPABASE_BUCKET}`);
    if (status === 401 || status === 403) {
      console.error('     排查: SERVICE_ROLE_KEY 是否失效或被轮换、是否误填 anon key、桶权限是否被改');
    } else if (status === 404) {
      console.error('     排查: 桶不存在或已被删除、SUPABASE_URL 是否指向了错误的项目');
    } else {
      console.error('     排查: Supabase 项目是否暂停/欠费，或部署环境无法访问外网');
    }
    console.error('     注意: 存储未恢复时，提交与后台都会失败；恢复后无需重启，下一次请求会自动重试');
  }
}

server.listen(PORT, '0.0.0.0', () => {
  console.log('');
  console.log('  ✨ LoveLive! 活动报批登记已启动');
  console.log('  ➜ 本机访问:  http://localhost:' + PORT);
  console.log('  ➜ 报批登记:  http://localhost:' + PORT + '/report');
  console.log('  ➜ 主办方后台: http://localhost:' + PORT + '/admin');
  console.log('  ➜ 填写暗号:  ' + FORM_CODE + (process.env.FORM_CODE ? '' : '（默认暗号，可用 FORM_CODE 环境变量修改）'));
  console.log('  ➜ 舞台证暗号: ' + STAGE_CODE + (process.env.STAGE_CODE ? '' : '（默认暗号，可用 STAGE_CODE 环境变量修改）'));
  console.log('  ➜ 后台口令:  ' + ADMIN_KEY + (process.env.ADMIN_KEY ? '' : '（默认口令，建议用 ADMIN_KEY 环境变量修改）'));
  console.log('  ➜ 数据存储:  ' + (USE_CLOUD_STORAGE ? 'Supabase 云端存储' : '本地 reports 目录'));
  storageSelfCheck();
  getProjects().then((projects) => {
    console.log('  ➜ 项目数量:  ' + projects.length);
    projects.forEach((p) => console.log(`     · ${p.name}（报批暗号 ${p.formCode} / 舞台证暗号 ${p.stageCode}）`));
  }).catch((err) => console.error('[项目] 读取项目配置失败:', err.message || err));
  console.log('  ➜ 局域网访问: http://<你的局域网IP>:' + PORT);
  console.log('');
});
