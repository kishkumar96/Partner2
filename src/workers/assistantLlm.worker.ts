/**
 * Runs the AI helper's model on this device's GPU (WebGPU), off the main thread, for the device test
 * (TC13, AssistantDeviceLab). The page talks to it through WebLLM's CreateWebWorkerMLCEngine.
 */
import { WebWorkerMLCEngineHandler } from '@mlc-ai/web-llm';

const handler = new WebWorkerMLCEngineHandler();
self.onmessage = (message: MessageEvent) => handler.onmessage(message);
