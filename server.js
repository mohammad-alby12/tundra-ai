import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import AdmZip from 'adm-zip';
import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';

const app = express();
const PORT = process.env.PORT || 8080;
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin: process.env.FRONTEND_ORIGIN?.split(',') || 'http://localhost:3000' }));
app.use(express.json({ limit: '2mb' }));
app.use('/api', rateLimit({ windowMs: 60_000, limit: 40, standardHeaders: true, legacyHeaders: false }));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 30 } });
const openai = process.env.OPENAI_API_KEY ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY }) : null;
const anthropic = process.env.ANTHROPIC_API_KEY ? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }) : null;

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const useGemini = Boolean(process.env.GEMINI_API_KEY);
const profiles = {
  infra: { provider: process.env.INFRA_PROVIDER || 'openai', model: process.env.INFRA_MODEL || 'gpt-4.1', fallback: 'anthropic', fallbackModel: 'claude-sonnet-4-5-20250929', system: 'You are INFRA, TUNDRA AI’s advanced reasoning and software engineering profile. Be rigorous, solve complex tasks carefully, and provide complete, correct implementations.' },
  verno: { provider: process.env.VERNO_PROVIDER || 'anthropic', model: process.env.VERNO_MODEL || 'claude-sonnet-4-5-20250929', fallback: 'openai', fallbackModel: 'gpt-4.1', system: 'You are VERNO, TUNDRA AI’s balanced general-purpose assistant. Be clear, useful, and accurate.' },
  indra: { provider: process.env.INDRA_PROVIDER || 'openai', model: process.env.INDRA_MODEL || 'gpt-4.1-mini', fallback: 'anthropic', fallbackModel: 'claude-3-5-haiku-latest', system: 'You are INDRA, TUNDRA AI’s fast and concise assistant for everyday tasks.' }
};
// Free mode: with GEMINI_API_KEY set, every profile uses Gemini (free tier), ignoring paid-provider settings.
if (useGemini) for (const p of Object.values(profiles)) Object.assign(p, { provider:'gemini', model:GEMINI_MODEL, fallback:'gemini', fallbackModel:GEMINI_MODEL });

function effortInstruction(effort) {
  return ({ low: 'Use a concise, efficient approach.', medium: 'Balance thoroughness and speed.', high: 'Analyze carefully and verify important details.', maximum: 'Use the most thorough reasoning available to this provider and model. Check edge cases and assumptions.' })[effort] || 'Balance thoroughness and speed.';
}
async function webSearch(query) {
  if (!process.env.TAVILY_API_KEY) return '';
  const r = await fetch('https://api.tavily.com/search', { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({ api_key:process.env.TAVILY_API_KEY, query, search_depth:'advanced', max_results:5 }) });
  if (!r.ok) throw new Error('Web search provider error');
  const data = await r.json();
  return (data.results || []).map(x => `- ${x.title}\n  ${x.url}\n  ${x.content}`).join('\n');
}
async function callProvider(provider, model, system, prompt, effort) {
  if (provider === 'openai' && openai) {
    const params = { model, instructions: system, input: prompt };
    // reasoning_effort is only accepted by supported reasoning models.
    if (/^(o[1-9]|o[34]|gpt-5)/i.test(model)) params.reasoning = { effort: effort === 'maximum' ? 'high' : effort };
    const response = await openai.responses.create(params);
    return response.output_text || 'No text response returned.';
  }
  if (provider === 'anthropic' && anthropic) {
    const response = await anthropic.messages.create({ model, max_tokens: 8192, system, messages:[{ role:'user', content:prompt }] });
    return response.content.filter(x => x.type === 'text').map(x => x.text).join('\n');
  }
  if (provider === 'gemini' && process.env.GEMINI_API_KEY) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method:'POST',
      headers:{ 'content-type':'application/json', 'x-goog-api-key':process.env.GEMINI_API_KEY },
      body:JSON.stringify({ systemInstruction:{ parts:[{ text:system }] }, contents:[{ role:'user', parts:[{ text:prompt }] }] })
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Gemini ${r.status}: ${data.error?.message || 'request failed'}`);
    return (data.candidates?.[0]?.content?.parts || []).map(x => x.text || '').join('') || 'No text response returned.';
  }
  throw new Error(`${provider} provider is not configured`);
}
app.get('/health', (_req,res) => res.json({ ok:true, service:'tundra-ai-api' }));

app.post('/api/chat', async (req,res) => {
  const schema = z.object({ message:z.string().min(1).max(100000), model:z.enum(['infra','verno','indra']).default('verno'), effort:z.enum(['low','medium','high','maximum']).default('medium'), history:z.array(z.object({ role:z.enum(['user','assistant']), content:z.string().max(20000) })).max(30).optional(), webSearch:z.boolean().optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error:'Invalid request', details:parsed.error.flatten() });
  const { message, model, effort, history = [], webSearch: wantsSearch } = parsed.data;
  const p = profiles[model];
  let searchContext = '';
  try {
    if (wantsSearch) searchContext = await webSearch(message);
    const prompt = [...history, { role:'user', content: message }].map(m => `${m.role.toUpperCase()}: ${m.content}`).join('\n\n') +
      (searchContext ? `\n\nWEB SEARCH RESULTS (cite URLs when useful):\n${searchContext}` : '');
    const system = `${p.system}\n\nEffort: ${effort}. ${effortInstruction(effort)}\nNever claim tools ran if they did not. Clearly state uncertainty.`;
    let usedProvider = p.provider;
    try {
      const answer = await callProvider(p.provider, p.model, system, prompt, effort);
      return res.json({ answer, model, provider:usedProvider, searched:Boolean(searchContext), sources:searchContext });
    } catch (primaryError) {
      usedProvider = p.fallback;
      const answer = await callProvider(p.fallback, p.fallbackModel, system, prompt, effort);
      return res.json({ answer, model, provider:usedProvider, fallback:true, searched:Boolean(searchContext), sources:searchContext });
    }
  } catch (e) {
    console.error(e);
    return res.status(502).json({ error:'AI request failed. Check provider keys, model IDs, and provider status.', detail: e.message });
  }
});

let geminiImageModel = process.env.GEMINI_IMAGE_MODEL || null;
async function pickGeminiImageModel() {
  if (geminiImageModel) return geminiImageModel;
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers:{ 'x-goog-api-key':process.env.GEMINI_API_KEY } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Gemini ${r.status}: ${data.error?.message || 'cannot list models'}`);
  const ok = (data.models || []).filter(m => /image/i.test(m.name) && !/imagen/i.test(m.name) && (m.supportedGenerationMethods || []).includes('generateContent')).map(m => m.name.replace(/^models\//, ''));
  if (!ok.length) throw new Error('No Gemini image model available for this API key');
  geminiImageModel = ok.find(n => /flash/i.test(n)) || ok[0];
  return geminiImageModel;
}
async function geminiImage(prompt) {
  const model = await pickGeminiImageModel();
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method:'POST', headers:{ 'content-type':'application/json', 'x-goog-api-key':process.env.GEMINI_API_KEY },
    body:JSON.stringify({ contents:[{ role:'user', parts:[{ text:prompt }] }], generationConfig:{ responseModalities:['TEXT','IMAGE'] } })
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Gemini ${model} ${r.status}: ${data.error?.message || 'request failed'}`);
  const part = (data.candidates?.[0]?.content?.parts || []).find(p => (p.inlineData || p.inline_data)?.data);
  const inline = part && (part.inlineData || part.inline_data);
  if (!inline) throw new Error('Gemini returned no image');
  return `data:${inline.mimeType || inline.mime_type || 'image/png'};base64,${inline.data}`;
}
async function pollinationsImage(prompt) {
  let last = 'unknown error';
  for (let i = 0; i < 3; i++) {
    const r = await fetch(`https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=1024&height=1024&nologo=true`, { signal: AbortSignal.timeout(60000) }).catch(e => ({ ok:false, status:0, statusText:e.message }));
    if (r.ok && /^image\//.test(r.headers.get('content-type') || '')) return `data:${r.headers.get('content-type')};base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}`;
    last = `${r.status} ${r.statusText || ''}`.trim();
    await new Promise(ok => setTimeout(ok, 3000));
  }
  throw new Error(`Pollinations: ${last}`);
}
app.post('/api/images/generate', async (req,res) => {
  const { prompt, size='1024x1024' } = req.body || {};
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4000) return res.status(400).json({ error:'A valid prompt is required.' });
  const errors = [];
  // Free path first when GEMINI_API_KEY is set, then free keyless fallback; OpenAI only if no Gemini key.
  if (process.env.GEMINI_API_KEY) {
    try { return res.json({ image: await geminiImage(prompt), provider:'gemini' }); } catch (e) { errors.push(e.message); }
  } else if (openai) {
    try {
      const result = await openai.images.generate({ model:'gpt-image-1', prompt, size, n:1 });
      const item = result.data?.[0];
      if (item?.b64_json) return res.json({ image:`data:image/png;base64,${item.b64_json}`, provider:'openai' });
    } catch (e) { errors.push(`OpenAI: ${e.message}`); }
  }
  try { return res.json({ image: await pollinationsImage(prompt), provider:'pollinations' }); } catch (e) { errors.push(e.message); }
  console.error('image generation failed', errors);
  return res.status(502).json({ error:'Gagal membuat gambar. Coba lagi sebentar.', detail:errors.join(' | ') });
});

app.post('/api/images/remove-background', upload.single('image'), async (req,res) => {
  if (!process.env.REMOVE_BG_API_KEY) return res.status(503).json({ error:'REMOVE_BG_API_KEY is not configured.' });
  if (!req.file) return res.status(400).json({ error:'Image file required.' });
  try {
    const form = new FormData();
    form.append('image_file', new Blob([req.file.buffer], { type:req.file.mimetype }), req.file.originalname);
    form.append('size','auto');
    const r = await fetch('https://api.remove.bg/v1.0/removebg', { method:'POST', headers:{ 'X-Api-Key':process.env.REMOVE_BG_API_KEY }, body:form });
    if (!r.ok) return res.status(r.status).json({ error:'Background removal provider failed.' });
    const buf = Buffer.from(await r.arrayBuffer());
    res.type('png').send(buf);
  } catch(e) { res.status(502).json({ error:'Background removal failed.', detail:e.message }); }
});

app.post('/api/security/check-url', async (req,res) => {
  const { url } = req.body || {};
  try {
    const parsed = new URL(url);
    if (!['http:','https:'].includes(parsed.protocol)) return res.status(400).json({ error:'Only HTTP and HTTPS URLs are supported.' });
  } catch { return res.status(400).json({ error:'Invalid URL.' }); }
  if (!process.env.GOOGLE_SAFE_BROWSING_KEY) return res.status(503).json({ error:'GOOGLE_SAFE_BROWSING_KEY is not configured.' });
  try {
    const r = await fetch(`https://safebrowsing.googleapis.com/v4/threatMatches:find?key=${encodeURIComponent(process.env.GOOGLE_SAFE_BROWSING_KEY)}`, {
      method:'POST', headers:{'content-type':'application/json'},
      body:JSON.stringify({ client:{ clientId:'tundra-ai', clientVersion:'1.0.0' }, threatInfo:{ threatTypes:['MALWARE','SOCIAL_ENGINEERING','UNWANTED_SOFTWARE','POTENTIALLY_HARMFUL_APPLICATION'], platformTypes:['ANY_PLATFORM'], threatEntryTypes:['URL'], threatEntries:[{url}] } })
    });
    if (!r.ok) return res.status(502).json({ error:'Safe Browsing request failed.' });
    const data = await r.json();
    const matches = data.matches || [];
    res.json({ safe:matches.length===0, verdict:matches.length ? 'threat-detected' : 'no-known-threat', matches:matches.map(x=>({ threatType:x.threatType, platformType:x.platformType })) , note:'No known match is not a guarantee that a URL is safe.' });
  } catch(e) { res.status(502).json({ error:'URL check failed.', detail:e.message }); }
});

app.post('/api/files/upload', upload.array('files',30), (req,res) => {
  const files = req.files || [];
  const output = files.map(f => {
    const name = f.originalname.replaceAll('\\','/').split('/').pop();
    if (name.toLowerCase().endsWith('.zip')) {
      try {
        const zip = new AdmZip(f.buffer);
        const entries = zip.getEntries().filter(e => !e.isDirectory && !e.entryName.startsWith('/') && !e.entryName.split('/').includes('..')).slice(0,300);
        return { name, type:'zip', entries:entries.map(e=>({ path:e.entryName, size:e.header.size, preview:e.header.size < 100000 && /\.(txt|md|js|ts|tsx|jsx|py|html|css|json|yml|yaml|sql|sh)$/i.test(e.entryName) ? e.getData().toString('utf8').slice(0,12000) : undefined })) };
      } catch { return { name, type:'error', error:'Invalid ZIP archive.' }; }
    }
    const textLike = f.mimetype.startsWith('text/') || /\.(txt|md|js|ts|tsx|jsx|py|html|css|json|yml|yaml|sql|sh)$/i.test(name);
    return { name, type:f.mimetype, size:f.size, text:textLike ? f.buffer.toString('utf8').slice(0,20000) : undefined, base64:!textLike && f.mimetype.startsWith('image/') ? f.buffer.toString('base64') : undefined };
  });
  res.json({ files:output });
});

app.post('/api/files/zip', (req,res) => {
  const schema = z.object({ files:z.array(z.object({ path:z.string().min(1).max(240), content:z.string().max(2_000_000) })).min(1).max(100) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error:'Invalid file list.' });
  try {
    const zip = new AdmZip();
    for (const f of parsed.data.files) {
      const clean = f.path.replaceAll('\\','/').split('/').filter(p=>p && p!=='.' && p!=='..').join('/');
      if (clean) zip.addFile(clean, Buffer.from(f.content,'utf8'));
    }
    res.setHeader('Content-Type','application/zip');
    res.setHeader('Content-Disposition','attachment; filename="tundra-generated-code.zip"');
    res.send(zip.toBuffer());
  } catch(e) { res.status(500).json({ error:'Could not create ZIP.' }); }
});

app.listen(PORT, () => console.log(`TUNDRA AI API listening on ${PORT}`));
