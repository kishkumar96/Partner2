'use client';

import { useEffect, useRef, useState } from 'react';
import { Cpu, Download, X } from 'lucide-react';
import type { AssistantContext } from '@/utils/assistantContext';
import { ANSWER_FORMAT, buildAssistantMessages, estimateTokens } from '@/utils/assistantPrompt';
import {
  LAB_MODELS,
  LAB_QUESTIONS,
  labModelId,
  scoreReply,
  summarise,
  type DeviceInfo,
  type QuestionResult,
} from '@/utils/assistantDeviceLab';

/**
 * Device test for the AI helper (TC13): can the model run on this laptop's own GPU, in the browser, while the
 * map is open? Opened with ?assistantLab=1. It downloads one small model (cached by the browser afterwards),
 * asks ten questions about the figures on screen, and measures time, speed, how often the figure check flags
 * an answer, and the map's frame rate meanwhile. "Download results" saves them to send back.
 *
 * WebLLM is loaded only here, on demand, so the dashboard's own bundle does not carry it.
 */

/** The context window these WebLLM builds use */
const CONTEXT_WINDOW = 4096;
const MAX_ANSWER_TOKENS = 768;

type Engine = Awaited<ReturnType<(typeof import('@mlc-ai/web-llm'))['CreateWebWorkerMLCEngine']>>;

async function detectDevice(): Promise<DeviceInfo> {
  const nav = navigator as Navigator & {
    gpu?: GPU;
    deviceMemory?: number;
  };
  const base = {
    secureContext: window.isSecureContext,
    deviceMemoryGB: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    cpuThreads: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null,
    browser: navigator.userAgent
      .replace(/\([^)]*\)/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
  };
  if (!nav.gpu) return { ...base, webgpu: false, gpu: null, shaderF16: false, maxBufferMB: null };
  const adapter = await nav.gpu.requestAdapter().catch(() => null);
  if (!adapter) return { ...base, webgpu: false, gpu: null, shaderF16: false, maxBufferMB: null };
  const info = (adapter as GPUAdapter & { info?: GPUAdapterInfo }).info;
  return {
    ...base,
    webgpu: true,
    gpu: info ? [info.vendor, info.architecture].filter(Boolean).join(' ') || null : null,
    shaderF16: adapter.features.has('shader-f16'),
    maxBufferMB: Math.round(adapter.limits.maxBufferSize / 2 ** 20),
  };
}

/** Frames per second over a callback's run, by counting animation frames */
async function withFrameRate<T>(run: () => Promise<T>): Promise<{ value: T; fps: number }> {
  let frames = 0;
  let counting = true;
  const tick = () => {
    frames += 1;
    if (counting) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  const start = performance.now();
  try {
    const value = await run();
    return { value, fps: frames / ((performance.now() - start) / 1000) };
  } finally {
    counting = false;
  }
}

export default function AssistantDeviceLab({
  getContext,
  onClose,
}: {
  getContext: () => AssistantContext;
  onClose: () => void;
}) {
  const [device, setDevice] = useState<DeviceInfo | null>(null);
  const [modelIndex, setModelIndex] = useState(1);
  const [progress, setProgress] = useState<string | null>(null);
  const [loadSeconds, setLoadSeconds] = useState<number | null>(null);
  const [wasCached, setWasCached] = useState<boolean | null>(null);
  const [idleFps, setIdleFps] = useState<number | null>(null);
  const [results, setResults] = useState<QuestionResult[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const engine = useRef<Engine | null>(null);
  const worker = useRef<Worker | null>(null);

  useEffect(() => {
    void detectDevice().then(setDevice);
    return () => {
      void engine.current?.unload().catch(() => {});
      worker.current?.terminate();
    };
  }, []);

  const modelId = device ? labModelId(LAB_MODELS[modelIndex], device.shaderF16) : null;

  const run = async () => {
    if (!device?.webgpu || !modelId || running) return;
    setRunning(true);
    setError(null);
    setResults([]);
    try {
      const webllm = await import('@mlc-ai/web-llm');
      // The map's frame rate with nothing else running, to compare with the rate during answers
      const idle = await withFrameRate(() => new Promise(resolve => setTimeout(resolve, 3000)));
      setIdleFps(idle.fps);

      if (!engine.current) {
        setWasCached(await webllm.hasModelInCache(modelId));
        worker.current = new Worker(new URL('../workers/assistantLlm.worker.ts', import.meta.url), {
          type: 'module',
        });
        const started = performance.now();
        engine.current = await webllm.CreateWebWorkerMLCEngine(worker.current, modelId, {
          initProgressCallback: report =>
            setProgress(`${Math.round(report.progress * 100)}% · ${report.text}`),
        });
        setLoadSeconds((performance.now() - started) / 1000);
        setProgress(null);
      }

      const context = getContext();
      for (const question of LAB_QUESTIONS) {
        const messages = buildAssistantMessages({ context, history: [], question });
        if (estimateTokens(messages) > CONTEXT_WINDOW - MAX_ANSWER_TOKENS) {
          setResults(r => [...r, failed(question, 'the view does not fit in the model context')]);
          continue;
        }
        const started = performance.now();
        try {
          const { value: reply, fps } = await withFrameRate(() =>
            engine.current!.chat.completions.create({
              messages,
              temperature: 0,
              max_tokens: MAX_ANSWER_TOKENS,
              response_format: { type: 'json_object', schema: JSON.stringify(ANSWER_FORMAT) },
            })
          );
          const extra = reply.usage?.extra;
          setResults(r => [
            ...r,
            {
              question,
              seconds: (performance.now() - started) / 1000,
              timeToFirstTokenS: extra?.time_to_first_token_s ?? null,
              decodeTokensPerS: extra?.decode_tokens_per_s ?? null,
              mapFps: fps,
              rawPreview: (reply.choices[0]?.message?.content ?? '').slice(0, 300),
              finishReason: reply.choices[0]?.finish_reason ?? null,
              error: null,
              ...scoreReply(reply.choices[0]?.message?.content ?? '', context),
            },
          ]);
        } catch (e) {
          setResults(r => [...r, failed(question, describeError(e))]);
          if (gpuLost(e)) {
            // The browser took the GPU away (out of memory, a driver reset, or too slow): the model is gone,
            // so the remaining questions cannot run. Load it again on the next run.
            setError(
              'The browser lost the GPU while answering (out of memory, a driver reset, or the GPU too slow). This device cannot run this model.'
            );
            engine.current = null;
            worker.current?.terminate();
            worker.current = null;
            break;
          }
        }
      }
    } catch (e) {
      // Not enough GPU memory, a lost device, or the download failing all land here
      setError(describeError(e));
    } finally {
      setRunning(false);
      setProgress(null);
    }
  };

  // The figures on screen as a case for the model trial (scripts/assistant-trial): works without a GPU too
  const saveCase = () => {
    const context = getContext();
    const name = [context.country, context.view, context.eventName].filter(Boolean).join(' · ');
    const file = {
      name,
      savedAt: new Date().toISOString(),
      context,
      questions: [...LAB_QUESTIONS],
    };
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' })
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = `ai-helper-case-${context.country}-${context.view}.json`
      .toLowerCase()
      .replace(/[^a-z0-9.-]+/g, '-');
    a.click();
    URL.revokeObjectURL(url);
  };

  const summary = summarise(results);
  const download = () => {
    const report = {
      test: 'PDIE AI helper device test (TC13)',
      at: new Date().toISOString(),
      device,
      model: modelId,
      modelWasCached: wasCached,
      loadSeconds,
      idleMapFps: idleFps,
      summary,
      results,
    };
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' })
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = `ai-helper-device-test-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <aside
      role="dialog"
      aria-label="AI helper device test"
      data-testid="assistant-device-lab"
      className="fixed bottom-4 left-4 z-[60] flex max-h-[80vh] w-[min(520px,calc(100vw-2rem))] flex-col overflow-y-auto rounded-xl border border-slate-600/70 bg-slate-900/95 p-4 text-sm text-slate-100 shadow-2xl"
    >
      <header className="mb-2 flex items-center justify-between">
        <p className="flex items-center gap-2 font-semibold">
          <Cpu className="h-4 w-4 text-sky-300" aria-hidden="true" /> AI helper: device test
        </p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="rounded p-1 hover:bg-slate-700/60"
        >
          <X className="h-4 w-4" />
        </button>
      </header>

      {!device ? (
        <p className="text-slate-400">Checking this device…</p>
      ) : !device.webgpu ? (
        <p role="alert" className="text-amber-200" data-testid="lab-no-webgpu">
          This browser cannot use the GPU for the helper (no WebGPU
          {device.secureContext ? '' : '; the page also needs HTTPS'}). On this device the helper
          would have to run on the SPC server.
        </p>
      ) : (
        <>
          <p className="text-xs text-slate-400" data-testid="lab-device">
            GPU: {device.gpu ?? 'not reported'} · 16-bit shaders: {device.shaderF16 ? 'yes' : 'no'}{' '}
            · largest buffer {device.maxBufferMB} MB
            {device.deviceMemoryGB ? ` · memory about ${device.deviceMemoryGB} GB` : ''}
          </p>
          <label className="mt-3 block text-xs text-slate-300">
            Model to test
            <select
              value={modelIndex}
              disabled={running || !!engine.current}
              onChange={event => setModelIndex(Number(event.target.value))}
              className="mt-1 block w-full rounded border border-slate-600 bg-slate-800 px-2 py-1.5"
            >
              {LAB_MODELS.map((model, index) => (
                <option key={model.name} value={index}>
                  {model.name}
                </option>
              ))}
            </select>
          </label>
          <p className="mt-1 text-[11px] text-slate-500">
            The first run downloads the model (roughly 0.3 to 2 GB); later runs use the
            browser&apos;s copy. Keep the map and hazard layers open while it runs.
          </p>
          <button
            type="button"
            onClick={() => void run()}
            disabled={running}
            className="mt-3 rounded-md bg-sky-500 px-3 py-1.5 font-semibold text-slate-950 disabled:opacity-50"
          >
            {running ? 'Running…' : `Run the ${LAB_QUESTIONS.length} questions`}
          </button>
        </>
      )}

      <button
        type="button"
        onClick={saveCase}
        data-testid="lab-save-case"
        className="mt-3 inline-flex items-center gap-1.5 self-start rounded-md border border-slate-600 px-3 py-1.5 text-xs hover:bg-slate-800"
      >
        <Download className="h-3.5 w-3.5" /> Save the figures on screen (for the model trial)
      </button>
      {progress && <p className="mt-2 text-xs text-slate-300">{progress}</p>}
      {error && (
        <p role="alert" className="mt-2 text-xs text-rose-300">
          Stopped: {error}
        </p>
      )}

      {(results.length > 0 || loadSeconds !== null) && (
        <div className="mt-3 space-y-1 text-xs" data-testid="lab-summary">
          {loadSeconds !== null && (
            <p>
              Model ready in {loadSeconds.toFixed(0)} s
              {wasCached ? ' (from the browser’s copy)' : ' (downloaded)'}
              {idleFps !== null ? ` · map ${idleFps.toFixed(0)} frames/s before` : ''}
            </p>
          )}
          <p>
            {summary.answered}/{results.length} answered · {summary.validForm} in the right form ·{' '}
            {summary.clean} passed the figure check · median{' '}
            {summary.medianSeconds?.toFixed(1) ?? '–'} s
            {summary.medianDecodeTokensPerS
              ? ` · ${summary.medianDecodeTokensPerS.toFixed(0)} tokens/s`
              : ''}
            {summary.medianMapFps
              ? ` · map ${summary.medianMapFps.toFixed(0)} frames/s while answering`
              : ''}
          </p>
          <ol className="list-decimal space-y-1 pl-5 text-slate-300">
            {results.map(r => (
              <li key={r.question}>
                <span className="text-slate-400">{r.question}</span>{' '}
                {r.error !== null ? (
                  <span className="text-rose-300">failed: {r.error}</span>
                ) : (
                  <span className={r.flagged ? 'text-amber-200' : 'text-emerald-200'}>
                    {r.seconds.toFixed(1)} s · {r.flagged ? 'flagged' : 'checked'}
                    {r.answer
                      ? ` · ${r.answer}`
                      : ` · reply: ${r.rawPreview || '(empty)'} (${r.finishReason ?? 'no reason'})`}
                  </span>
                )}
              </li>
            ))}
          </ol>
          {!running && results.length > 0 && (
            <button
              type="button"
              onClick={download}
              className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-slate-600 px-3 py-1.5 hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" /> Download results
            </button>
          )}
        </div>
      )}
    </aside>
  );
}

/** The GPU device was lost, after which the loaded model cannot be used */
function gpuLost(e: unknown): boolean {
  return /device.*lost|Instance reference no longer exists|already been disposed/i.test(
    describeError(e)
  );
}

/** Some WebGPU and WebLLM errors carry no message: say what kind it was instead of nothing */
function describeError(e: unknown): string {
  if (e instanceof Error) return e.message || e.name || 'error with no message';
  return String(e) || 'error with no message';
}

function failed(question: string, message: string): QuestionResult {
  return {
    question,
    seconds: 0,
    timeToFirstTokenS: null,
    decodeTokensPerS: null,
    validForm: false,
    flagged: true,
    problems: [],
    answer: null,
    mapFps: null,
    rawPreview: null,
    finishReason: null,
    error: message,
  };
}
