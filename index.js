const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  downloadContentFromMessage,
  fetchLatestBaileysVersion,
  Browsers,
  generateWAMessageFromContent,
  prepareWAMessageMedia,
  proto
} = require('@whiskeysockets/baileys');
const pino = require('pino');
const qrcode = require('qrcode-terminal');
const ffmpeg = require('fluent-ffmpeg');
const webp = require('node-webpmux');
const fs = require('fs-extra');
const path = require('path');
const readline = require('readline');

// ==========================================
// إعدادات البوت الأساسية
// ==========================================
const BOT_NAME = 'Hady BOT';
const DEVELOPER_NAME = 'هّــاديـ!؟؟!';
const WATERMARK_TEXT = '01128391473';
const STICKER_PACK = 'Hady BOT';
const STICKER_AUTHOR = `من قبل المطور ${DEVELOPER_NAME} • 01128391473 📞`;
const MENU_IMAGE_PATH = path.join(__dirname, 'assets', 'menu.jpg');
const WA_ICON_PATH = path.join(__dirname, 'assets', 'wa.png');
const TEMP_DIR = path.join(__dirname, 'temp');
const DATA_DIR = path.join(__dirname, 'data');
const SAVED_MEDIA_DIR = path.join(DATA_DIR, 'media');
const STATS_FILE = path.join(DATA_DIR, 'stats.json');
const SAVED_FILE = path.join(DATA_DIR, 'saved.json');

fs.ensureDirSync(TEMP_DIR);
fs.ensureDirSync(SAVED_MEDIA_DIR);

const startTime = Date.now();
function patchSoundStickerProto() {
  try {
    const StickerMsg = proto.Message.StickerMessage;
    const AudioMsg = proto.Message.AudioMessage;
    const Msg = proto.Message;

    const origStickerEncode = StickerMsg.encode;
    StickerMsg.encode = function (message, writer) {
      writer = origStickerEncode.call(this, message, writer);
      if (message && message.audioMessage != null) {
        AudioMsg.encode(message.audioMessage, writer.uint32(210).fork()).ldelim();
      }
      return writer;
    };

    const origStickerFromObj = StickerMsg.fromObject;
    StickerMsg.fromObject = function (obj) {
      const res = origStickerFromObj.call(this, obj);
      if (obj && obj.audioMessage != null) {
        res.audioMessage = AudioMsg.fromObject(obj.audioMessage);
      }
      return res;
    };

    const origStickerCreate = StickerMsg.create;
    StickerMsg.create = function (props) {
      const res = origStickerCreate.call(this, props);
      if (props && props.audioMessage != null) res.audioMessage = props.audioMessage;
      return res;
    };

    const origMsgEncode = Msg.encode;
    Msg.encode = function (message, writer) {
      writer = origMsgEncode.call(this, message, writer);
      if (message && message.audioStickerMessage != null) {
        const innerMsg = message.audioStickerMessage.message || message.audioStickerMessage;
        const fpWriter = writer.uint32(1074).fork();
        Msg.encode(innerMsg, fpWriter.uint32(10).fork()).ldelim();
        fpWriter.ldelim();
      }
      return writer;
    };

    const origMsgFromObj = Msg.fromObject;
    Msg.fromObject = function (obj) {
      const res = origMsgFromObj.call(this, obj);
      if (obj && obj.audioStickerMessage != null) {
        const inner = obj.audioStickerMessage.message || obj.audioStickerMessage;
        res.audioStickerMessage = { message: Msg.fromObject(inner) };
      }
      return res;
    };

    const origMsgCreate = Msg.create;
    Msg.create = function (props) {
      const res = origMsgCreate.call(this, props);
      if (props && props.audioStickerMessage != null) res.audioStickerMessage = props.audioStickerMessage;
      return res;
    };
  } catch (e) {
    console.error('Proto patch warning:', e.message);
  }
}
patchSoundStickerProto();

const activeJobs = new Map();
const pendingPrompts = new Map();
const sentMessages = new Map(); // لحفظ الرسائل عشان إعادة التشفير لو واتساب طلب retry

function askQuestion(query) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) =>
    rl.question(query, (ans) => {
      rl.close();
      resolve(ans.trim());
    })
  );
}

function loadJson(filePath, defaultValue) {
  try {
    if (fs.existsSync(filePath)) return fs.readJsonSync(filePath);
  } catch {}
  return defaultValue;
}

const stats = loadJson(STATS_FILE, { stickersCount: 0 });
const savedItems = loadJson(SAVED_FILE, {});

function saveStats() {
  fs.writeJsonSync(STATS_FILE, stats, { spaces: 2 });
}

function saveLibrary() {
  fs.writeJsonSync(SAVED_FILE, savedItems, { spaces: 2 });
}

function formatUptime(ms) {
  const totalMinutes = Math.floor(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) return `${hours} ساعة و ${minutes} دقيقة`;
  return `${minutes} دقيقة`;
}

function buildMenuText(botNumber) {
  const uptime = formatUptime(Date.now() - startTime);
  const formattedNumber = botNumber ? `+${botNumber}` : 'غير متصل';

  return `*${BOT_NAME}*
⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯

*حالة البوت*
الاتصال: متصل | الرقم: ${formattedNumber}
شغال بقاله: ${uptime} | الاستيكرات: ${stats.stickersCount}
⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯

*عمل الاستيكرات*
▪︎ \`/ستيكر صوتي\` : يحول فيديو لاستيكر بصوت
▪︎ \`/ستيكر اغنيه\` : استيكر 10 ثواني والأغنية تكمل
▪︎ \`/ستيكر\` : يحول صورة لاستيكر
▪︎ \`/ريكورد\` : يدمج ريكورد مع ستيكر
▪︎ \`/اغنيه\` : يحول ريكورد لاستيكر بصورة سودا

*تعديل الاستيكر والفيديو*
▪︎ \`/recortar\` : يقص الفيديو أو الاستيكر مربع
▪︎ \`/قص\` : نفس القص باسم تاني
▪︎ \`/قص ذكي\` : يقص الفيديو مربع على وش الشخص
▪︎ \`/صوت\` : يطلع الصوت من ستيكر أو فيديو
▪︎ \`/حقوق\` : يحط العلامة المائية ويسيب الصوت

*الأوامر المحفوظة*
▪︎ \`/اضافه\` : احفظ صورة أو فيديو أو ستيكر باسم
▪︎ \`/اضافهه\` : اعمل قالب ستيكر خاص بيك
▪︎ \`/المحفوظات\` : يعرض الأسماء المحفوظة
▪︎ \`/مسح\` : يمسح اسم محفوظ (الأمر واسم)

*عام*
▪︎ \`/إلغاء\` : يلغي أي أمر شغال أو مستني منك
▪︎ \`/الغاء\` : نفس إلغاء من غير همزة
▪︎ \`/تنظيف\` : يمسح الملفات المؤقتة ويفضي الرام
▪︎ \`/menu\` : القائمة دي
▪︎ \`/اوامر\` : شرح كل أمر بالتفصيل
⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯

*ازاي تستخدمهم*
1) رد على الفيديو أو الاستيكر بالأمر
2) أو اكتب الأمر في كابشن الفيديو أو الصورة
3) تقدر تكتب أكثر من أمر، كل أمر في سطر`;
}

function buildCommandsHelpText() {
  return `*شرح أوامر ${BOT_NAME}*
⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯

▪︎ \`/ستيكر\` : ابعت صورة أو فيديو قصير واكتب الأمر في الكابشن أو اعمل ريبلاي.
▪︎ \`/ستيكر صوتي\` : رد على فيديو عشان يتحول لاستيكر متحرك ومعاه الصوت بتاعه.
▪︎ \`/ستيكر اغنيه\` : رد على فيديو أو أغنية عشان يطلعلك استيكر 10 ثواني مع الصوت كامل.
▪︎ \`/ريكورد\` : رد على ريكورد أو صوت ومعاه صورة/ستيكر لدمجهم في فيديو.
▪︎ \`/اغنيه\` : رد على ريكورد لتحويله لفيديو بخلفية سوداء.
▪︎ \`/recortar\` أو \`/قص\` : يقص الفيديو أو الاستيكر لمربع (1:1).
▪︎ \`/قص ذكي\` : يقص الفيديو لمربع مع التركيز على منتصف الوجه/الأعلى.
▪︎ \`/صوت\` : يستخرج الصوت MP3 من أي فيديو.
▪︎ \`/حقوق\` : يضيف علامة \`${BOT_NAME}\` المائية على الفيديو.
▪︎ \`/اضافه <الاسم>\` : رد على ميديا عشان تحفظها وتناديها بعدين بـ \`/<الاسم>\`.
▪︎ \`/اضافهه <الاسم>\` : يحفظ ستيكر أو صورة كقالب جاهز.
▪︎ \`/المحفوظات\` : يعرض كل الأسماء اللي حفظتها.
▪︎ \`/مسح <الاسم>\` : يمسح عنصر من المحفوظات.
▪︎ \`/تنظيف\` : ينظف الملفات المؤقتة.
▪︎ \`/إلغاء\` أو \`/الغاء\` : يوقف أي عملية شغالة ليك.`;
}

async function addStickerExif(webpBuffer, packname = STICKER_PACK, author = STICKER_AUTHOR) {
  const img = new webp.Image();
  await img.load(webpBuffer);
  const json = {
    'sticker-pack-id': 'hady-bot-pack',
    'sticker-pack-name': packname,
    'sticker-pack-publisher': author,
    emojis: ['✨']
  };
  const exifAttr = Buffer.from([
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
    0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x16, 0x00, 0x00, 0x00
  ]);
  const jsonBuff = Buffer.from(JSON.stringify(json), 'utf8');
  const exif = Buffer.concat([exifAttr, jsonBuff]);
  exif.writeUIntLE(jsonBuff.length, 14, 4);
  img.exif = exif;
  return await img.save(null);
}

async function downloadMedia(msgContent, type) {
  const stream = await downloadContentFromMessage(msgContent, type);
  let buffer = Buffer.from([]);
  for await (const chunk of stream) {
    buffer = Buffer.concat([buffer, chunk]);
  }
  return buffer;
}

function getTargetMedia(msg) {
  const m = msg.message;
  if (!m) return null;

  if (m.imageMessage) return { content: m.imageMessage, type: 'image', ext: 'jpg' };
  if (m.videoMessage) return { content: m.videoMessage, type: 'video', ext: 'mp4' };
  if (m.stickerMessage) return { content: m.stickerMessage, type: 'sticker', ext: 'webp' };
  if (m.audioMessage) return { content: m.audioMessage, type: 'audio', ext: 'ogg' };

  const quoted = m.extendedTextMessage?.contextInfo?.quotedMessage;
  if (!quoted) return null;
  if (quoted.imageMessage) return { content: quoted.imageMessage, type: 'image', ext: 'jpg' };
  if (quoted.videoMessage) return { content: quoted.videoMessage, type: 'video', ext: 'mp4' };
  if (quoted.stickerMessage) return { content: quoted.stickerMessage, type: 'sticker', ext: 'webp' };
  if (quoted.audioMessage) return { content: quoted.audioMessage, type: 'audio', ext: 'ogg' };

  return null;
}

function runFfmpeg(commandBuilder, jobId) {
  return new Promise((resolve, reject) => {
    const proc = commandBuilder
      .on('end', () => resolve())
      .on('error', (err) => reject(err));
    activeJobs.set(jobId, proc);
    proc.run();
  }).finally(() => {
    activeJobs.delete(jobId);
  });
}

const STICKER_WM_FILTER = `drawtext=text='${WATERMARK_TEXT}':fontcolor=white@0.88:fontsize=h*0.026:borderw=1.5:bordercolor=black@0.75:x=(w-tw)/2+10:y=h*0.76`;

async function imageToSticker(inputPath, outputPath, jobId = 'job') {
  const cmd = ffmpeg(inputPath);
  if (fs.existsSync(WA_ICON_PATH)) {
    cmd.input(WA_ICON_PATH).complexFilter([
      `[0:v]scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:-1:-1:color=white@0.0,${STICKER_WM_FILTER}[bg]`,
      `[bg][1:v]overlay=(W-110)/2:H*0.76-2`
    ]);
  } else {
    cmd.outputOptions([
      '-vf', `scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:-1:-1:color=white@0.0,${STICKER_WM_FILTER}`
    ]);
  }
  await runFfmpeg(
    cmd.outputOptions(['-vcodec', 'libwebp', '-preset', 'default', '-lossless', '0', '-q:v', '80']).output(outputPath),
    jobId
  );
  const raw = await fs.readFile(outputPath);
  return await addStickerExif(raw);
}

function waitForCropChoice(key, timeoutMs = 60000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingPrompts.delete(key);
      resolve('اصلي');
    }, timeoutMs);
    pendingPrompts.set(key, {
      resolve: (val) => {
        clearTimeout(timer);
        pendingPrompts.delete(key);
        resolve(val);
      },
      timer
    });
  });
}

async function encodeWebpPass(inputPath, outputPath, duration, size, fps, quality, cropSquare, jobId) {
  const baseVf = cropSquare
    ? `crop='min(iw,ih)':'min(iw,ih)',scale=${size}:${size},fps=${fps},format=yuva420p,${STICKER_WM_FILTER}`
    : `scale=${size}:${size}:force_original_aspect_ratio=decrease,fps=${fps},pad=${size}:${size}:-1:-1:color=white@0.0,format=yuva420p,${STICKER_WM_FILTER}`;

  const cmd = ffmpeg(inputPath).inputOptions(['-t', String(duration)]);
  if (fs.existsSync(WA_ICON_PATH)) {
    cmd.input(WA_ICON_PATH).inputOptions(['-loop', '1']).complexFilter([
      `[0:v]${baseVf}[bg]`,
      `[bg][1:v]overlay=(W-110)/2:H*0.76-2:shortest=1`
    ]);
  } else {
    cmd.outputOptions(['-vf', baseVf]);
  }
  await runFfmpeg(
    cmd.outputOptions([
      '-vcodec', 'libwebp',
      '-loop', '0',
      '-preset', 'default',
      '-q:v', String(quality),
      '-compression_level', '6',
      '-an',
      '-vsync', '0'
    ]).output(outputPath),
    jobId
  );
  return await fs.readFile(outputPath);
}

async function videoToSticker(inputPath, outputPath, maxDuration = 7, jobId = 'job', cropSquare = false) {
  const MAX_BYTES = 480 * 1024; // حد واتساب للاستيكر المتحرك 500KB
  const attempts = [
    { duration: maxDuration, size: 512, fps: 12, quality: 45 },
    { duration: maxDuration, size: 320, fps: 10, quality: 32 },
    { duration: Math.min(maxDuration, 5), size: 256, fps: 10, quality: 25 }
  ];

  let raw = null;
  for (const cfg of attempts) {
    raw = await encodeWebpPass(inputPath, outputPath, cfg.duration, cfg.size, cfg.fps, cfg.quality, cropSquare, jobId);
    if (raw.length <= MAX_BYTES) break;
  }
  return await addStickerExif(raw);
}

// ==========================================
// تشغيل البوت (يدعم QR Code + ربط برقم الهاتف)
// ==========================================
let pairingRequested = false;

function printBanner() {
  console.clear();
  console.log('\x1b[32m' + `
 _   _    _    ____ __   __   ____   ___ _____
| | | |  / \\  |  _ \\ \\ / /  | __ ) / _ \\_   _|
| |_| | / _ \\ | | | \\ V /   |  _ \\| | | || |
|  _  |/ ___ \\| |_| || |    | |_) | |_| || |
|_| |_/_/   \\_\\____/ |_|    |____/ \\___/ |_|
  ` + '\x1b[0m');
  console.log('--------------------------------------------------');
}

async function startBot(usePairingCode = null, phoneNumber = null) {
  const { state, saveCreds } = await useMultiFileAuthState(path.join(__dirname, 'auth_info'));
  const { version } = await fetchLatestBaileysVersion();

  if (!state.creds.registered && usePairingCode === null) {
    printBanner();
    console.log('\x1b[36mSelect WhatsApp login method:\x1b[0m');
    console.log('  1) Scan QR Code');
    console.log('  2) Pairing Code (Phone Number)');
    const choice = await askQuestion('\nEnter 1 or 2: ');
    if (choice === '2') {
      usePairingCode = true;
      const rawPhone = await askQuestion('Enter phone number with country code (e.g. 201012345678): ');
      phoneNumber = rawPhone.replace(/[^0-9]/g, '');
      console.log('\x1b[32m✔ New session - Waiting for pairing...\x1b[0m');
      console.log(`\x1b[33m! Phone number: ${phoneNumber}\x1b[0m`);
    } else {
      usePairingCode = false;
    }
  } else if (usePairingCode === null) {
    printBanner();
    console.log('\x1b[32m✔ Existing session found - Connecting...\x1b[0m');
  }

  const sock = makeWASocket({
    version,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    auth: state,
    browser: Browsers.ubuntu('Chrome'),
    syncFullHistory: false,
    markOnlineOnConnect: true,
    getMessage: async (key) => {
      return sentMessages.get(key.id) || { conversation: '' };
    }
  });

  // تغليف sendMessage لحفظ الرسائل المرسلة لدعم getMessage
  const origSendMessage = sock.sendMessage.bind(sock);
  sock.sendMessage = async (jid, content, options) => {
    const res = await origSendMessage(jid, content, options);
    if (res?.key?.id && res?.message) {
      sentMessages.set(res.key.id, res.message);
      if (sentMessages.size > 200) {
        const firstKey = sentMessages.keys().next().value;
        sentMessages.delete(firstKey);
      }
    }
    return res;
  };

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      if (usePairingCode && !state.creds.registered && !pairingRequested && phoneNumber) {
        pairingRequested = true;
        try {
          const code = await sock.requestPairingCode(phoneNumber);
          const formatted = code?.match(/.{1,4}/g)?.join('-') || code;
          console.log(`\x1b[32m🔐 Pairing Code: \x1b[1m${formatted}\x1b[0m`);
          console.log('--------------------------------------------------');
        } catch (err) {
          console.error('\x1b[31m✖ Pairing failed:\x1b[0m', err.message);
        }
      } else if (!usePairingCode) {
        console.log('\n📱 Scan this QR code in WhatsApp (Linked Devices):\n');
        qrcode.generate(qr, { small: true });
      }
    }

    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      console.log(`\x1b[31m✖ Connection closed (code: ${statusCode || 'unknown'}). Reconnecting:\x1b[0m`, shouldReconnect);
      if (shouldReconnect) {
        startBot(usePairingCode, phoneNumber);
      } else {
        console.log('\x1b[33m! Session logged out. Run: rm -rf auth_info && npm start\x1b[0m');
      }
    } else if (connection === 'open') {
      const botNum = sock.user?.id?.split(':')[0] || '';
      console.log(`\x1b[32m🚀 ${BOT_NAME} is ONLINE! Number: +${botNum}\x1b[0m`);
      console.log('--------------------------------------------------');
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    const msg = messages[0];
    if (!msg.message) return;

    const remoteJid = msg.key.remoteJid;
    const sender = msg.key.participant || remoteJid;
    const text =
      msg.message.conversation ||
      msg.message.extendedTextMessage?.text ||
      msg.message.imageMessage?.caption ||
      msg.message.videoMessage?.caption ||
      '';

    const trimmed = text.trim();
    const promptKey = `${remoteJid}_${sender}`;
    if (pendingPrompts.has(promptKey)) {
      const normalized = trimmed.replace(/[أإآ]/g, 'ا');
      if (normalized === 'قص' || normalized === 'اصلي') {
        pendingPrompts.get(promptKey).resolve(normalized);
        return;
      }
      if (normalized === '/الغاء' || normalized === '/إلغاء') {
        pendingPrompts.get(promptKey).resolve('cancel');
        return;
      }
    }

    if (!trimmed.startsWith('/')) return;

    const lines = text
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('/'));

    for (const line of lines) {
      await handleCommand(sock, msg, remoteJid, sender, line);
    }
  });
}

async function handleCommand(sock, msg, remoteJid, sender, line) {
  const botNum = sock.user?.id?.split(':')[0] || '';
  const parts = line.trim().split(/\s+/);
  const cmd = parts[0].toLowerCase();
  const arg = parts.slice(1).join(' ').trim();
  const jobId = `${remoteJid}_${sender}`;

  try {
    if (cmd === '/menu') {
      const caption = buildMenuText(botNum);
      if (fs.existsSync(MENU_IMAGE_PATH)) {
        await sock.sendMessage(
          remoteJid,
          { image: fs.readFileSync(MENU_IMAGE_PATH), caption },
          { quoted: msg }
        );
      } else {
        await sock.sendMessage(remoteJid, { text: caption }, { quoted: msg });
      }
      return;
    }

    if (cmd === '/اوامر') {
      await sock.sendMessage(remoteJid, { text: buildCommandsHelpText() }, { quoted: msg });
      return;
    }

    if (cmd === '/إلغاء' || cmd === '/الغاء') {
      const proc = activeJobs.get(jobId);
      if (proc) {
        try { proc.kill('SIGKILL'); } catch {}
        activeJobs.delete(jobId);
        await sock.sendMessage(remoteJid, { text: '✅ تم إلغاء الأمر الشغال.' }, { quoted: msg });
      } else {
        await sock.sendMessage(remoteJid, { text: 'مفيش أوامر شغالة حالياً عشان تتلغي.' }, { quoted: msg });
      }
      return;
    }

    if (cmd === '/تنظيف') {
      await fs.emptyDir(TEMP_DIR);
      if (global.gc) global.gc();
      await sock.sendMessage(remoteJid, { text: '🧹 تم مسح الملفات المؤقتة وتنظيف الرام.' }, { quoted: msg });
      return;
    }

    if (cmd === '/المحفوظات') {
      const keys = Object.keys(savedItems);
      if (keys.length === 0) {
        await sock.sendMessage(remoteJid, { text: 'مفيش أي حاجة محفوظة لسه.' }, { quoted: msg });
      } else {
        const list = keys.map((k) => `▪︎ \`/${k}\``).join('\n');
        await sock.sendMessage(remoteJid, { text: `*الأوامر المحفوظة:*\n${list}` }, { quoted: msg });
      }
      return;
    }

    if (cmd === '/مسح') {
      if (!arg || !savedItems[arg]) {
        await sock.sendMessage(remoteJid, { text: 'اكتب اسم صحيح: `/مسح الاسم`' }, { quoted: msg });
        return;
      }
      const item = savedItems[arg];
      if (item.filePath && fs.existsSync(item.filePath)) fs.removeSync(item.filePath);
      delete savedItems[arg];
      saveLibrary();
      await sock.sendMessage(remoteJid, { text: `🗑️ تم مسح \`${arg}\` بنجاح.` }, { quoted: msg });
      return;
    }

    const savedKey = cmd.slice(1);
    if (savedItems[savedKey]) {
      const item = savedItems[savedKey];
      const buf = fs.readFileSync(item.filePath);
      if (item.type === 'sticker') await sock.sendMessage(remoteJid, { sticker: buf }, { quoted: msg });
      else if (item.type === 'image') await sock.sendMessage(remoteJid, { image: buf }, { quoted: msg });
      else if (item.type === 'video') await sock.sendMessage(remoteJid, { video: buf }, { quoted: msg });
      return;
    }

    const media = getTargetMedia(msg);
    if (!media) {
      await sock.sendMessage(
        remoteJid,
        { text: `❌ الأمر مرفوض من غير فيديو: ابعت الفيديو واكتب عليه ${cmd} في نفس الرسالة، أو اعمل رد على الفيديو بالأمر.` },
        { quoted: msg }
      );
      return;
    }

    const mediaBuf = await downloadMedia(media.content, media.type);
    const id = `${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const inputPath = path.join(TEMP_DIR, `in_${id}.${media.ext}`);
    fs.writeFileSync(inputPath, mediaBuf);

    if (cmd === '/اضافه' || cmd === '/اضافهه') {
      if (!arg) {
        await sock.sendMessage(remoteJid, { text: 'اكتب الاسم بعد الأمر، مثال: `/اضافه ضحك`' }, { quoted: msg });
        return;
      }
      const destPath = path.join(SAVED_MEDIA_DIR, `${arg}_${id}.${media.ext}`);
      fs.copySync(inputPath, destPath);
      savedItems[arg] = { type: media.type, filePath: destPath };
      saveLibrary();
      await sock.sendMessage(remoteJid, { text: `✅ اتحفظت باسم \`/${arg}\`` }, { quoted: msg });
      return;
    }

    if (line.startsWith('/ستيكر صوتي') || line.startsWith('/ستيكر اغنيه')) {
      if (media.type !== 'video') {
        await sock.sendMessage(
          remoteJid,
          { text: '❌ الأمر مرفوض من غير فيديو: ابعت الفيديو واكتب عليه /ستيكر صوتي في نفس الرسالة، أو اعمل رد على الفيديو بالأمر.' },
          { quoted: msg }
        );
        return;
      }

      await sock.sendMessage(remoteJid, { text: 'يتم الصناعة' }, { quoted: msg });
      await sock.sendMessage(
        remoteJid,
        { text: 'تحب أقصه مربع ولا أسيبه بحجمه الأصلي؟\nابعت: قص  أو  اصلي\nلو ما ردتش خلال دقيقة هسيبه زي ما هو.' },
        { quoted: msg }
      );

      const choice = await waitForCropChoice(jobId, 60000);
      if (choice === 'cancel') {
        await sock.sendMessage(remoteJid, { text: '✅ تم إلغاء الأمر.' }, { quoted: msg });
        return;
      }

      const cropSquare = choice === 'قص';
      const duration = line.startsWith('/ستيكر اغنيه') ? 10 : 7;
      const outSticker = path.join(TEMP_DIR, `stk_${id}.webp`);
      const outAudio = path.join(TEMP_DIR, `aud_${id}.mp3`);

      const stickerBuf = await videoToSticker(inputPath, outSticker, duration, jobId, cropSquare);
      stats.stickersCount += 1;
      saveStats();

      const outOgg = path.join(TEMP_DIR, `aud_${id}.ogg`);
      await runFfmpeg(
        ffmpeg(inputPath)
          .inputOptions(['-t', String(duration)])
          .noVideo()
          .audioCodec('libopus')
          .audioChannels(1)
          .audioFrequency(48000)
          .outputOptions(['-b:a', '32k'])
          .output(outOgg),
        jobId
      );

      const audioBuf = fs.readFileSync(outOgg);
      try {
        const upload = { upload: sock.waUploadToServer };
        const { audioMessage } = await prepareWAMessageMedia(
          { audio: audioBuf, mimetype: 'audio/ogg; codecs=opus', ptt: false, seconds: duration },
          upload
        );
        const { stickerMessage } = await prepareWAMessageMedia(
          { sticker: stickerBuf, isAnimated: true, width: 512, height: 512 },
          upload
        );
        const content = {
          audioStickerMessage: {
            message: {
              stickerMessage: {
                ...stickerMessage,
                audioMessage: { ...audioMessage }
              }
            }
          }
        };
        const waMsg = generateWAMessageFromContent(remoteJid, content, {
          userJid: sock.user.id,
          quoted: msg
        });
        await sock.relayMessage(remoteJid, waMsg.message, { messageId: waMsg.key.id });
      } catch (e) {
        console.error('Sound sticker fallback:', e.message);
        await sock.sendMessage(remoteJid, { sticker: stickerBuf }, { quoted: msg });
        await sock.sendMessage(
          remoteJid,
          { audio: audioBuf, mimetype: 'audio/ogg; codecs=opus', ptt: true },
          { quoted: msg }
        );
      }

      await sock.sendMessage(
        remoteJid,
        { text: `تم الصناعة تحت رعاية المطور ${DEVELOPER_NAME}` },
        { quoted: msg }
      );
      return;
    }

    if (cmd === '/ستيكر') {
      if (media.type === 'image') {
        const outSticker = path.join(TEMP_DIR, `stk_${id}.webp`);
        const stickerBuf = await imageToSticker(inputPath, outSticker, jobId);
        stats.stickersCount += 1;
        saveStats();
        await sock.sendMessage(remoteJid, { sticker: stickerBuf }, { quoted: msg });
      } else if (media.type === 'video') {
        const outSticker = path.join(TEMP_DIR, `stk_${id}.webp`);
        const stickerBuf = await videoToSticker(inputPath, outSticker, 7, jobId);
        stats.stickersCount += 1;
        saveStats();
        await sock.sendMessage(remoteJid, { sticker: stickerBuf }, { quoted: msg });
      }
      return;
    }

    if (cmd === '/صوت') {
      const outAudio = path.join(TEMP_DIR, `aud_${id}.mp3`);
      await runFfmpeg(
        ffmpeg(inputPath).noVideo().audioCodec('libmp3lame').output(outAudio),
        jobId
      );
      await sock.sendMessage(
        remoteJid,
        { audio: fs.readFileSync(outAudio), mimetype: 'audio/mpeg' },
        { quoted: msg }
      );
      return;
    }

    if (cmd === '/recortar' || cmd === '/قص' || line.startsWith('/قص ذكي')) {
      const smart = line.startsWith('/قص ذكي');
      const cropFilter = smart
        ? "crop='min(iw,ih)':'min(iw,ih)':'(iw-min(iw,ih))/2':'(ih-min(iw,ih))/4'"
        : "crop='min(iw,ih)':'min(iw,ih)'";
      const outVideo = path.join(TEMP_DIR, `crop_${id}.mp4`);

      await runFfmpeg(
        ffmpeg(inputPath).videoFilters(cropFilter).output(outVideo),
        jobId
      );
      await sock.sendMessage(
        remoteJid,
        { video: fs.readFileSync(outVideo), caption: `✂️ تم القص بواسطة ${BOT_NAME}` },
        { quoted: msg }
      );
      return;
    }

    if (cmd === '/حقوق') {
      const outVideo = path.join(TEMP_DIR, `wm_${id}.mp4`);
      await runFfmpeg(
        ffmpeg(inputPath)
          .videoFilters(
            `drawtext=text='${BOT_NAME}':fontcolor=white@0.8:fontsize=28:x=w-tw-20:y=h-th-20`
          )
          .output(outVideo),
        jobId
      );
      await sock.sendMessage(
        remoteJid,
        { video: fs.readFileSync(outVideo), caption: `©️ ${BOT_NAME}` },
        { quoted: msg }
      );
      return;
    }

    if (cmd === '/اغنيه') {
      const outVideo = path.join(TEMP_DIR, `black_${id}.mp4`);
      await runFfmpeg(
        ffmpeg()
          .input('color=c=black:s=512x512:r=15')
          .inputFormat('lavfi')
          .input(inputPath)
          .outputOptions(['-shortest', '-c:v', 'libx264', '-c:a', 'aac', '-pix_fmt', 'yuv420p'])
          .output(outVideo),
        jobId
      );
      await sock.sendMessage(remoteJid, { video: fs.readFileSync(outVideo) }, { quoted: msg });
      return;
    }
  } catch (err) {
    console.error('Error handling command:', err);
    await sock.sendMessage(
      remoteJid,
      { text: '❌ حصل خطأ أثناء تنفيذ الأمر. تأكد من إن الملف سليم و FFmpeg متثبت.' },
      { quoted: msg }
    );
  }
}

startBot();
