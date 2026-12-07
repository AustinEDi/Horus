import { cleanDescription } from './text.js';

// SmolVLM-256M-Instruct (Apache-2.0, about 0.26B parameters, runs in under 1 GB of GPU memory) through
// Transformers.js (Apache-2.0), loaded only when asked. Weights download once and the browser keeps them.
const LIB_VERSION = '3.5.2';
export const TRANSFORMERS_URL = `https://cdn.jsdelivr.net/npm/@huggingface/transformers@${LIB_VERSION}`;
export const MODEL_ID = 'HuggingFaceTB/SmolVLM-256M-Instruct';

/** Which backend to use: WebGPU when the browser has it, otherwise WASM (works, but is slow). */
export function pickDevice(nav = globalThis.navigator) {
  return nav && 'gpu' in nav && nav.gpu ? 'webgpu' : 'wasm';
}

/** Weight precision per part: small for the heavy parts, so the download and memory stay low. */
export function dtypeFor(device) {
  return device === 'webgpu'
    ? { embed_tokens: 'fp16', vision_encoder: 'q4', decoder_model_merged: 'q4' }
    : { embed_tokens: 'q8', vision_encoder: 'q8', decoder_model_merged: 'q8' };
}

/**
 * createSmolVlmEngine({ onProgress }) -> { name, device, init(), describe(canvas, prompt, {maxTokens, onToken}), close() }
 * onProgress({file, loaded, total}) is called while the model downloads.
 */
export function createSmolVlmEngine({ moduleUrl = TRANSFORMERS_URL, modelId = MODEL_ID, device = pickDevice(), onProgress } = {}) {
  let T = null, processor = null, model = null;
  return {
    name: 'smolvlm-256m',
    device,
    async init() {
      T = await import(moduleUrl);
      const progress_callback = (p) => {
        if (p && p.status === 'progress' && onProgress) onProgress({ file: p.file, loaded: p.loaded, total: p.total });
      };
      processor = await T.AutoProcessor.from_pretrained(modelId, { progress_callback });
      model = await T.AutoModelForVision2Seq.from_pretrained(modelId, { dtype: dtypeFor(device), device, progress_callback });
    },
    async describe(canvas, prompt, { maxTokens = 120, onToken } = {}) {
      if (!model) throw new Error('The describe model is not loaded. Call init() first.');
      const image = await T.RawImage.fromCanvas(canvas);
      const messages = [{ role: 'user', content: [{ type: 'image' }, { type: 'text', text: prompt }] }];
      const text = processor.apply_chat_template(messages, { add_generation_prompt: true });
      const inputs = await processor(text, [image], { do_image_splitting: false });
      const streamer = onToken ? new T.TextStreamer(processor.tokenizer, { skip_prompt: true, skip_special_tokens: true, callback_function: onToken }) : undefined;
      const out = await model.generate({ ...inputs, do_sample: false, repetition_penalty: 1.1, max_new_tokens: maxTokens, ...(streamer ? { streamer } : {}) });
      const promptLen = inputs.input_ids.dims.at(-1);
      const decoded = processor.batch_decode(out.slice(null, [promptLen, null]), { skip_special_tokens: true });
      return cleanDescription(decoded[0]);
    },
    async close() {
      try { await model?.dispose?.(); } catch { /* already gone */ }
      model = null; processor = null; T = null;
    },
  };
}
