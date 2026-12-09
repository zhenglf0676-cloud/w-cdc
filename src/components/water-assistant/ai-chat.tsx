'use client';
import type { SimulationContext } from '@/lib/groundwater/report';
import { useEffect, useRef, useState } from 'react';
import { Check, CircleAlert, Droplets, FileSpreadsheet, ImageIcon, Loader2, Paperclip, Send, X } from 'lucide-react';
import Image from 'next/image';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AnalysisEvidence } from './analysis-evidence';
import { HistoryEvidence } from './history-evidence';
import { ChartDownloads } from './chart-downloads';
import { chartsFromEvidence } from '@/lib/water-assistant/chart-evidence';
import { reusesPreviousChart, wantsChartDownload } from '@/lib/water-assistant/chart-export';
import { ToolEvidence } from './tool-evidence';
import { AnswerContent } from './answer-content';
import type { KnowledgeSource } from '@/lib/water-assistant/knowledge';
import { assistantFetch, AssistantSessionError } from '@/lib/water-assistant/request';
import { readAssistantStream, type AssistantResult, type ProgressStep } from '@/lib/water-assistant/progress';
import type { AgentPlan } from '@/lib/water-assistant/workflow';

const MAX_ASSISTANT_IMAGE_BYTES = 2 * 1024 * 1024;
type Message = { simulationId?: string; role: 'user' | 'assistant'; content: string; imageName?: string; imageObservation?: string; downloadEvidence?: unknown[]; evidence?: unknown[]; sources?: KnowledgeSource[]; toolTrace?: unknown; progress?: ProgressStep[]; plan?: AgentPlan; outcome?: AssistantResult['outcome'] };
type ImportPreview = { success: boolean; count: number; errorCount: number; errors: string[]; warnings: string[]; approvedOutlets: string[]; approvedPollutants: string[]; sample: { outlet: string; time: string; pollutant: string; value: number; unit: string; threshold: number }[] };

function ProgressList({ steps }: { steps: ProgressStep[] }) {
  return <ol className="mt-2 space-y-1.5 border-l border-teal-200 pl-3 text-xs text-slate-600">
    {steps.map(step => <li key={step.id} className="flex items-center gap-2">
      {step.state === 'running' ? <Loader2 className="size-3.5 shrink-0 animate-spin text-teal-600" aria-hidden="true" />
        : step.state === 'done' ? <Check className="size-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
          : <CircleAlert className="size-3.5 shrink-0 text-amber-600" aria-hidden="true" />}
      <span className={step.state === 'running' ? 'font-semibold text-teal-800' : ''}>{step.label}{step.state === 'failed' ? ' · 未完成' : ''}</span>
    </li>)}
  </ol>;
}

function PlanList({ plan, progress, finished = false, outcome }: { plan: AgentPlan; progress: ProgressStep[]; finished?: boolean; outcome?: AssistantResult['outcome'] }) {
  return <div className="mt-3 rounded-xl border border-teal-100 bg-white/80 p-3 text-xs">
    <p className="font-semibold text-teal-900">本轮任务计划{plan.revision ? ` · 根据结果补充 ${plan.revision} 步` : plan.source === 'fallback' ? ' · 基础方案' : ''}</p>
    <ol className="mt-2 space-y-1.5">
      {plan.steps.map((step, index) => {
        const executions = step.tool ? progress.filter(item => item.tool === step.tool) : [];
        const state = step.tool ? executions.some(item => item.state === 'done') ? 'done' : executions.at(-1)?.state : finished ? outcome === 'needs_input' ? 'waiting' : 'done' : undefined;
        return <li key={step.id} className="flex items-center gap-2 text-slate-600">
          <span className={`flex size-4 shrink-0 items-center justify-center rounded-full text-[10px] ${state === 'done' ? 'bg-emerald-100 text-emerald-700' : state === 'failed' || (finished && !state) ? 'bg-amber-100 text-amber-700' : 'bg-teal-50 text-teal-600'}`}>
            {state === 'done' ? <Check className="size-3" /> : state === 'failed' || (finished && !state) ? '!' : index + 1}
          </span>
          <span className={state === 'running' ? 'font-semibold text-teal-800' : ''}>{step.label}{step.reason && <span className="ml-1 text-teal-600">· {step.reason}</span>}</span>
          {finished && step.tool && !state && <span className="shrink-0 text-amber-700">{outcome === 'needs_input' ? '待补充' : '未完成'}</span>}
        </li>;
      })}
    </ol>
  </div>;
}

export function AiChat({ userId, scope, canImport, simulation, onClearSimulation }: { userId: string; scope: string; canImport: boolean; simulation?: SimulationContext; onClearSimulation?: () => void }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loginRequired, setLoginRequired] = useState(false);
  const [progress, setProgress] = useState<ProgressStep[]>([]);
  const progressRef = useRef<ProgressStep[]>([]);
  const [plan, setPlan] = useState<AgentPlan | null>(null);
  const planRef = useRef<AgentPlan | null>(null);
  const pending = useRef<AbortController | null>(null);
  const importRequest = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const conversation = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState('');
  const [imageError, setImageError] = useState('');
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState('');
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    pending.current?.abort(); setBusy(false); setError(''); setProgress([]); setPlan(null);
  }, [simulation?.id]);
  useEffect(() => {
    setMessages([]); setError(''); setLoginRequired(false); setBusy(false); setQuestion(''); setFile(null); setImportPreview(null); setImportError(''); setImportBusy(false); setImageFile(null); setImageError(''); setProgress([]); progressRef.current = []; setPlan(null); planRef.current = null;
    return () => { pending.current?.abort(); importRequest.current?.abort(); };
  }, [userId]);
  useEffect(() => {
    if (!imageFile) { setImagePreview(''); return; }
    const url = URL.createObjectURL(imageFile);
    setImagePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [imageFile]);
  useEffect(() => { conversation.current?.scrollTo({ top: conversation.current.scrollHeight, behavior: 'smooth' }); }, [messages, busy, progress, plan, error, importPreview, importError]);
  async function uploadExcel(selected: File, preview: boolean, signal: AbortSignal) {
    const form = new FormData(); form.append('file', selected);
    const response = await assistantFetch(token => fetch(`/api/enterprise/monitoring/upload-excel?${preview ? 'preview=1' : 'strict=1'}`, { method: 'POST', headers: { 'x-session': token }, body: form, signal }), signal);
    const data = await response.json();
    if (!response.ok) throw new Error([data.error, ...(data.errors ?? []).slice(0, 3)].filter(Boolean).join('；') || 'Excel 处理失败');
    return data;
  }
  async function selectFile(selected: File) {
    importRequest.current?.abort();
    setFile(selected); setImportPreview(null); setImportError('');
    if (!/\.xlsx?$/i.test(selected.name) || selected.size > 2 * 1024 * 1024) { setImportError('请选择不超过2MB的 .xlsx 或 .xls 文件'); return; }
    const controller = new AbortController(); importRequest.current = controller; setImportBusy(true);
    try {
      const data: ImportPreview = await uploadExcel(selected, true, controller.signal);
      if (!controller.signal.aborted) setImportPreview(data);
    } catch (e) { if (!controller.signal.aborted) setImportError(e instanceof Error ? e.message : '预检失败，请重试'); }
    finally { if (importRequest.current === controller) { setImportBusy(false); importRequest.current = null; } }
  }
  function selectImage(selected: File) {
    if (busy || importBusy) return;
    setImageError('');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(selected.type) || selected.size > MAX_ASSISTANT_IMAGE_BYTES || !selected.size) {
      setImageError('请选择不超过 2MB 的 PNG、JPG 或 WEBP 图片');
      return;
    }
    setImageFile(selected);
  }
  async function imageDataUrl(selected: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('读取图片失败'));
      reader.onerror = () => reject(new Error('读取图片失败'));
      reader.readAsDataURL(selected);
    });
  }
  async function confirmImport() {
    if (!file || !importPreview?.success || importBusy || busy) return;
    const controller = new AbortController(); importRequest.current = controller; setImportBusy(true); setImportError('');
    try {
      const data: { count: number; warnings: string[]; warningRecords: { id: string; at: string }[] } = await uploadExcel(file, false, controller.signal);
      if (controller.signal.aborted) return;
      setMessages(previous => [...previous,
        { role: 'user', content: `上传 Excel：${file.name}` },
        { role: 'assistant', content: `已按现有 Excel 规则录入 ${data.count} 条监测记录${data.warnings.length ? `，其中 ${data.warnings.length} 类指标出现超阈值记录` : ''}。你可以接着问我：“分析刚录入的这段时间的数据”。` },
      ]);
      window.dispatchEvent(new CustomEvent('water-monitoring-imported', { detail: { userId, warnings: data.warnings, warningRecords: data.warningRecords } }));
      setFile(null); setImportPreview(null);
    } catch (e) { if (!controller.signal.aborted) setImportError(e instanceof Error ? e.message : '录入失败，请重试'); }
    finally { if (importRequest.current === controller) { setImportBusy(false); importRequest.current = null; } }
  }
  async function downloadKnowledge(source: KnowledgeSource) {
    if (!source.documentId) return;
    try {
      const res = await assistantFetch(token => fetch(`/api/assistant/knowledge/${source.documentId}/file`, { headers: { 'x-auth-token': token } }));
      if (!res.ok) { const data = await res.json(); throw new Error(data.error || '资料下载失败'); }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a'); anchor.href = url; anchor.download = source.fileName ?? source.title;
      anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (e) { setError(e instanceof Error ? e.message : '资料下载失败'); }
  }
  async function send() {
    if (busy || importBusy || (!question.trim() && !imageFile)) return;
    // A plain follow-up exports the already-authorized snapshot, not a fresh default date range.
    if (!simulation && !imageFile && reusesPreviousChart(question)) {
      const previous = messages.findLast(message => !message.simulationId && message.role === 'assistant' && (message.evidence || message.downloadEvidence));
      const snapshot = previous?.evidence ?? previous?.downloadEvidence ?? [];
      const available = chartsFromEvidence(snapshot).length > 0;
      setMessages([...messages, { role: 'user', content: question.trim() }, {
        role: 'assistant',
        content: available ? '【结论】已为上一轮分析图表提供下载入口，点击下方“下载 PNG”即可保存。\n【提醒】沿用上一轮的数据快照，日期和统计口径见图片；未重新查询或更新数据。' : '【结论】上一轮没有可下载的监测图表。\n【提醒】请先指定有监测记录的日期进行分析，再要求导出图表。',
        ...(available ? { downloadEvidence: snapshot } : {}),
      }]);
      setQuestion(''); setError('');
      return;
    }
    const controller = new AbortController(); pending.current = controller;
    const next: Message[] = [...messages, { role: 'user', simulationId: simulation?.id, content: question.trim() || '请描述图片中的内容，并说明能确认什么、不能确认什么。', imageName: imageFile?.name }];
    progressRef.current = [{ id: 'auth', label: '验证登录与访问权限', state: 'running' }];
    planRef.current = null; setPlan(null); setProgress(progressRef.current); setBusy(true); setError(''); setLoginRequired(false);
    try {
      const dataUrl = imageFile ? await imageDataUrl(imageFile) : undefined;
      controller.signal.throwIfAborted();
      const payload = JSON.stringify({ messages: next.filter(m => m.simulationId === simulation?.id).slice(-11).map(({ role, content }) => ({ role, content })), ...(simulation ? { simulation } : {}), ...(imageFile && dataUrl ? { image: { name: imageFile.name.slice(0, 120), dataUrl } } : {}) });
      const response = await assistantFetch(token => fetch('/api/assistant/chat', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'x-auth-token': token }, body: payload, signal: controller.signal }), controller.signal);
      if (!response.ok) { const failure = await response.json(); throw new Error(failure.error || '分析失败'); }
      const onProgress = (step: ProgressStep) => {
        if (controller.signal.aborted) return;
        const index = progressRef.current.findIndex(item => item.id === step.id);
        progressRef.current = index === -1 ? [...progressRef.current, step] : progressRef.current.map(item => item.id === step.id ? step : item);
        setProgress(progressRef.current);
      };
      const onPlan = (nextPlan: AgentPlan) => { if (!controller.signal.aborted) { planRef.current = nextPlan; setPlan(nextPlan); } };
      const streamed = response.headers.get('content-type')?.includes('text/event-stream');
      const data: AssistantResult = streamed
        ? await readAssistantStream(response, onProgress, controller.signal, onPlan) : await response.json();
      if (controller.signal.aborted) return;
      setMessages([...next, { role: 'assistant', simulationId: simulation?.id, content: data.answer, downloadEvidence: !imageFile && wantsChartDownload(question) ? data.evidence : undefined, imageObservation: data.imageObservation, evidence: data.evidence, sources: data.sources, toolTrace: data.toolTrace, progress: streamed ? progressRef.current : [], plan: data.plan ?? planRef.current ?? undefined, outcome: data.outcome }]); setQuestion(''); setImageFile(null);
    } catch (e) { if (!controller.signal.aborted) { setLoginRequired(e instanceof AssistantSessionError); setError(e instanceof Error ? e.message : '网络异常，请重试'); } }
    finally { if (pending.current === controller) { setBusy(false); setProgress([]); progressRef.current = []; setPlan(null); planRef.current = null; pending.current = null; } }
  }
  return <div className="relative flex h-full min-h-0 flex-col bg-white"
    onDragEnter={e => { if (!e.dataTransfer.types.includes('Files')) return; e.preventDefault(); dragDepth.current++; setDragging(true); }}
    onDragLeave={e => { e.preventDefault(); dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false); }}
    onDragOver={e => { if (!e.dataTransfer.types.includes('Files')) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }}
    onDrop={e => { e.preventDefault(); dragDepth.current = 0; setDragging(false); if (busy || importBusy) return; if (e.dataTransfer.files.length !== 1) { setImageError('一次请添加一张图片或一个 Excel 文件'); return; } const selected = e.dataTransfer.files[0]; if (!selected) return; if (selected.type.startsWith('image/')) selectImage(selected); else if (canImport) void selectFile(selected); else setImageError('请添加 PNG、JPG 或 WEBP 图片'); }}
    onPaste={e => { const selected = [...e.clipboardData.files].find(item => item.type.startsWith('image/')); if (selected && !busy && !importBusy) { e.preventDefault(); selectImage(selected); } }}>
    <div className="flex shrink-0 items-center gap-2 border-b border-teal-100 bg-white px-5 py-3 text-sm text-slate-500">
      <span className="size-2 rounded-full bg-emerald-500" aria-hidden="true" />AI 对话 <span className="text-slate-300">/</span> {scope}数据
    </div>
    <div ref={conversation} className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-5" role="log" aria-label="小水滴对话记录" aria-live="polite">
      {!messages.length && <div className="rounded-2xl border border-teal-100 bg-teal-50/60 p-4 text-sm text-slate-700">
        <p className="font-medium text-teal-900">嗨，我是小水滴！</p>
        <p className="mt-2 leading-relaxed">直接问我监测情况、系统操作或标准适用范围，也可以像聊天一样继续追问。我只会读取你有权限查看的数据。</p>
        <div className="mt-4 flex flex-wrap gap-2">
          {(scope === '所属园区' ? ['园区哪些企业比历史正常时期波动更大？', '近7天哪些企业有超阈值记录？', 'GB/T 14848适用于排污口吗？'] : ['现在和以前正常时相比，哪些污染物波动变大？', '本企业近7天和历史CDC有什么变化？', '我的排污口和审批阈值是什么？']).map(example => <Button key={example} type="button" size="sm" variant="outline" className="h-auto whitespace-normal rounded-full border-teal-200 bg-white py-1.5 text-left text-xs text-teal-800" onClick={() => { setQuestion(example); input.current?.focus(); }}>{example}</Button>)}
        </div>
      </div>}
      {messages.map((m, i) => <div key={i} className={`flex gap-2 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
        {m.role === 'assistant' && <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-teal-100 text-teal-700"><Droplets className="size-4" /></span>}
        <div className={`min-w-0 rounded-2xl px-3.5 py-3 text-sm leading-relaxed shadow-sm ${m.role === 'user' ? 'max-w-[88%] rounded-tr-sm bg-teal-700 text-white' : 'w-full max-w-[calc(100%-2.25rem)] rounded-tl-sm border border-slate-100 bg-slate-50 text-slate-800'}`}>
          {m.simulationId && <p className="mb-1 text-xs opacity-70">仿真分析{m.simulationId !== simulation?.id ? ' · 历史报告' : ' · 本次报告'}</p>}
          {m.role === 'assistant' ? <AnswerContent content={m.content} /> : <>{m.imageName && <p className="mb-1 flex items-center gap-1 text-xs text-teal-100"><ImageIcon className="size-3.5" />图片 · {m.imageName}</p>}<p className="whitespace-pre-wrap break-words">{m.content}</p></>}
          {m.imageObservation && <details className="mt-3 rounded-xl border border-teal-100 bg-white px-3 py-2 text-xs"><summary className="cursor-pointer font-medium text-teal-800">查看图片识别内容</summary><p className="mt-2 whitespace-pre-wrap text-slate-600">{m.imageObservation}</p><p className="mt-2 text-slate-500">图片观察仅供分析，不是数据库监测记录。</p></details>}
          {m.role === 'assistant' && (!!m.progress?.length || !!m.plan) && <details className="mt-3 rounded-xl border border-teal-100 bg-white px-3 py-2 text-xs"><summary className="cursor-pointer font-medium text-teal-800">查看本次任务计划与分析过程</summary>{m.plan && <PlanList plan={m.plan} progress={m.progress ?? []} finished outcome={m.outcome} />}{!!m.progress?.length && <ProgressList steps={m.progress} />}</details>}
          <AnalysisEvidence evidence={m.evidence} admin={scope === '所属园区'} />
          <HistoryEvidence evidence={m.evidence} />
          {m.downloadEvidence && <ChartDownloads evidence={m.downloadEvidence} />}
          <ToolEvidence evidence={m.evidence} trace={m.toolTrace} />
          {!!m.sources?.length && <div className="mt-3 space-y-2 border-t border-teal-100 pt-3" aria-label="参考资料"><p className="text-xs font-medium text-teal-800">资料依据</p>{m.sources.map((source, sourceIndex) => <details key={source.id} className="rounded-lg border border-slate-200 bg-white p-2 text-xs"><summary className="cursor-pointer text-slate-700"><span className="font-semibold text-teal-800">[{source.citation ?? `资料${sourceIndex + 1}`}]</span> {source.title} · {source.section}</summary><p className="mt-2 whitespace-pre-wrap text-slate-600">{source.excerpt}</p><p className="mt-1 text-slate-500">{source.version}</p>{source.url && <a href={source.url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-teal-700 underline">查看来源</a>}{source.hasFile && <button type="button" onClick={() => void downloadKnowledge(source)} className="ml-3 mt-1 text-teal-700 underline">下载资料原件</button>}</details>)}</div>}
        </div>
      </div>)}
      {busy && <div className="flex gap-2" aria-label="小水滴分析过程">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-teal-100 text-teal-700"><Droplets className="size-4" /></span>
        <div className="min-w-0 w-full max-w-[calc(100%-2.25rem)] rounded-2xl rounded-tl-sm border border-teal-100 bg-gradient-to-br from-teal-50 to-white px-4 py-3 shadow-sm">
          <div className="flex items-center justify-between gap-3"><p className="text-sm font-semibold text-teal-900">小水滴正在分析</p><Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => { pending.current?.abort(); setBusy(false); setProgress([]); progressRef.current = []; setPlan(null); planRef.current = null; }}>取消</Button></div>
          <p role="status" className="mt-1 text-xs text-teal-700">{progress.find(step => step.state === 'running')?.label ?? '正在整理结果'}…</p>
          {plan && <PlanList plan={plan} progress={progress} />}
          <ProgressList steps={progress} />
        </div>
      </div>}
      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error} {loginRequired && <a href="/login" className="font-semibold underline">前往登录</a>}</p>}
      {file && <div className="rounded-2xl border border-teal-200 bg-teal-50/70 p-4 text-sm text-slate-700">
        <div className="flex items-center gap-2 font-medium text-teal-900"><FileSpreadsheet className="size-5 shrink-0" /><span className="min-w-0 flex-1 truncate" title={file.name}>{file.name}</span><Button size="icon" variant="ghost" aria-label="取消上传文件" disabled={importBusy} onClick={() => { setFile(null); setImportPreview(null); setImportError(''); }}><X className="size-4" /></Button></div>
        {importBusy && <p className="mt-2 flex items-center gap-2 text-xs text-teal-700" role="status"><Loader2 className="size-3 animate-spin" />正在{importPreview ? '录入' : '预检'}…</p>}
        {importPreview && <>
          <p className="mt-2 text-xs">可录入 <strong>{importPreview.count}</strong> 条监测记录；发现 <strong>{importPreview.errorCount}</strong> 处问题。</p>
          {!!importPreview.warnings.length && <p className="mt-1 text-xs text-amber-700">预警指标：{importPreview.warnings.join('、')}（按账号审批阈值判断）</p>}
          {!!importPreview.errors.length && <ul className="mt-2 list-inside list-disc space-y-1 text-xs text-red-700">{importPreview.errors.map((item, i) => <li key={i}>{item}</li>)}</ul>}
          {!!importPreview.approvedOutlets.length && <p className="mt-2 text-xs text-slate-600">本企业可用排污口：{importPreview.approvedOutlets.slice(0, 8).join('、')}</p>}
          {!!importPreview.approvedPollutants.length && <p className="mt-1 text-xs text-slate-600">已审批指标：{importPreview.approvedPollutants.join('、')}</p>}
          {!!importPreview.sample.length && <div className="mt-3 overflow-x-auto rounded-lg border border-teal-100 bg-white"><table className="w-full min-w-[420px] text-left text-xs"><thead className="bg-slate-50 text-slate-600"><tr><th className="p-2">排污口</th><th className="p-2">北京时间</th><th className="p-2">指标</th><th className="p-2">数值</th></tr></thead><tbody>{importPreview.sample.map((r, i) => <tr key={i} className="border-t border-slate-100"><td className="p-2">{r.outlet}</td><td className="p-2">{new Date(r.time).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}</td><td className="p-2">{r.pollutant}</td><td className="p-2">{r.value} {r.unit}</td></tr>)}</tbody></table></div>}
          <p className="mt-3 text-xs text-slate-600">确认后会保存到当前企业的监测数据。演示数据请只在测试账号录入，避免混入真实记录。</p>
          <Button className="mt-3 bg-teal-700 hover:bg-teal-800" size="sm" disabled={!importPreview.success || importBusy || busy} onClick={() => void confirmImport()}>确认录入 {importPreview.count} 条</Button>
        </>}
      </div>}
      {importError && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{importError}</p>}
      {simulation && <div className="mx-3 mb-2 flex items-center justify-between rounded-lg bg-sky-50 p-2 text-xs text-sky-900"><span>已关联本次仿真 · 关注浓度 {simulation.threshold} mg/L · 仿真数据不等同监测记录</span><Button size="sm" variant="ghost" onClick={onClearSimulation}>关闭关联</Button></div>}
      {imageError && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{imageError}</p>}
    </div>
    <div className="shrink-0 border-t border-slate-100 bg-white p-4">
      {imageFile && <div className="mb-3 flex items-center gap-3 rounded-xl border border-teal-100 bg-teal-50 p-2 text-xs text-teal-800">
        {imagePreview && <Image src={imagePreview} alt="待发送图片预览" width={48} height={48} unoptimized className="size-12 shrink-0 rounded-lg object-cover" />}
        <span className="min-w-0 flex-1 truncate" title={imageFile.name}>{imageFile.name} · 图片提问</span>
        <Button type="button" size="icon" variant="ghost" aria-label="移除图片" disabled={busy} onClick={() => { setImageFile(null); setImageError(''); }}><X className="size-4" /></Button>
      </div>}
      <form onSubmit={e => { e.preventDefault(); void send(); }} className="flex items-center gap-2">
        {canImport && <><input ref={fileInput} type="file" accept=".xlsx,.xls" className="sr-only" aria-label="上传 Excel 监测数据" onChange={e => { const selected = e.target.files?.[0]; if (selected) void selectFile(selected); e.target.value = ''; }} /><Button type="button" size="icon" variant="ghost" aria-label="添加 Excel 文件" title="上传 Excel 文件" onClick={() => fileInput.current?.click()}><Paperclip className="size-4" /></Button></>}
        <input ref={imageInput} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label="添加图片提问" onChange={e => { const selected = e.target.files?.[0]; if (selected) selectImage(selected); e.target.value = ''; }} />
        <Button type="button" size="icon" variant="ghost" aria-label="添加图片提问" title="添加图片提问" disabled={busy || importBusy} onClick={() => imageInput.current?.click()}><ImageIcon className="size-4" /></Button>
        <Input ref={input} aria-label="向小水滴提问" maxLength={2000} value={question} onChange={e => setQuestion(e.target.value)} disabled={busy || importBusy} placeholder="问问小水滴，或继续追问…" className="min-w-0 flex-1 rounded-xl" />
        <Button type="submit" aria-label="发送问题" className="shrink-0 rounded-xl bg-teal-700 hover:bg-teal-800" disabled={busy || importBusy || (!question.trim() && !imageFile)}><Send className="size-4" /><span className="hidden sm:inline">发送</span></Button>
      </form>
      <div className="mt-2 flex items-center justify-between gap-2 text-xs text-slate-500"><span>{canImport ? '可拖入图片或 Excel · Excel 先预检再录入' : '可拖入或粘贴图片提问 · 仅分析所属园区数据'}</span>{!!messages.length && <Button size="sm" variant="ghost" className="h-auto px-1 py-0 text-xs" disabled={busy} onClick={() => { setMessages([]); setError(''); }}>清空对话</Button>}</div>
    </div>
    {dragging && <div className="pointer-events-none absolute inset-3 z-10 flex items-center justify-center rounded-2xl border-2 border-dashed border-teal-500 bg-teal-50/95 text-sm font-medium text-teal-800">{canImport ? '松开以添加图片或 Excel 文件' : '松开以添加图片'}</div>}
  </div>;
}
