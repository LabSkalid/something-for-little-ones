export const IMAGE_MODELS = [
  {
    id: 'openai/gpt-image-2',
    label: 'GPT Image 2 — прежняя модель',
  },
  {
    id: 'x-ai/grok-imagine-image-2.0',
    label: 'Grok Imagine 2.0 — чистый контур, плотность около 5–6',
  },
] as const;

export type ImageModelId = (typeof IMAGE_MODELS)[number]['id'];

export function isImageModelId(value: string): value is ImageModelId {
  return IMAGE_MODELS.some((model) => model.id === value);
}

export function currentImageModel(): ImageModelId {
  const raw = process.env.OPENROUTER_IMAGE_MODEL || 'openai/gpt-image-2';
  return isImageModelId(raw) ? raw : 'openai/gpt-image-2';
}
