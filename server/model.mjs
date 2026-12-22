// kredit-maliki: Template oleh Maliki Saputra (@malikisaputra) — https://malikisaputra.biz.id.
import { postJson, providerEndpoint } from './provider.mjs';

export const outputText = (response) => (Array.isArray(response?.output) ? response.output : [])
  .filter((item) => item?.type === 'message').flatMap((item) => Array.isArray(item.content) ? item.content : [])
  .filter((item) => item?.type === 'output_text' && typeof item.text === 'string').map((item) => item.text).join('\n');

export function createModel(config) {
  const usage = { inputTokens: 0, outputTokens: 0 };
  const endpoint = providerEndpoint(config.baseUrl, config.apiFormat);
  const transport = { signal: config.signal, fetchImpl: config.fetchImpl, meter: config.meter };
  async function responses(body) {
    const data = await postJson(endpoint, config.apiKey, { model: config.model, store: false, ...body }, transport);
    if (data?.status !== 'completed') throw new Error('Respons AI belum lengkap atau formatnya tidak sesuai. Periksa AI_API_FORMAT atau persempit tugas.');
    if (!outputText(data)) throw new Error('AI tidak menghasilkan laporan. Permintaan mungkin ditolak.');
    usage.inputTokens += data.usage?.input_tokens ?? 0;
    usage.outputTokens += data.usage?.output_tokens ?? 0;
    return data;
  }
  return {
    usage, responses,
    async json(name, instructions, input, schema, maxTokens = 5000) {
      const system = `${instructions}\nKeluarkan JSON sesuai schema: ${JSON.stringify(schema)}`;
      let text;
      if (config.apiFormat === 'chat-completions') {
        const data = await postJson(endpoint, config.apiKey, {
          model: config.model,
          messages: [{ role: 'system', content: system }, { role: 'user', content: JSON.stringify(input) }],
          response_format: config.jsonMode === 'json_schema'
            ? { type: 'json_schema', json_schema: { name, strict: true, schema } } : { type: 'json_object' },
          max_tokens: maxTokens,
        }, transport);
        const choice = data?.choices?.[0];
        if (choice?.message?.refusal) throw new Error('AI menolak permintaan. Coba topik lain.');
        if (choice?.finish_reason !== 'stop' || typeof choice.message?.content !== 'string' || !choice.message.content.trim()) {
          throw new Error('Respons Chat Completions belum lengkap atau formatnya tidak sesuai. Periksa model dan AI_API_FORMAT.');
        }
        usage.inputTokens += data.usage?.prompt_tokens ?? 0;
        usage.outputTokens += data.usage?.completion_tokens ?? 0;
        text = choice.message.content;
      } else {
        const data = await responses({
          instructions: system, input: JSON.stringify(input), max_output_tokens: maxTokens,
          text: { format: config.jsonMode === 'json_schema' ? { type: 'json_schema', name, strict: true, schema } : { type: 'json_object' } },
        });
        text = outputText(data);
      }
      try { return JSON.parse(text); }
      catch { throw new Error('Format laporan AI tidak dapat dibaca. Silakan coba kembali.'); }
    },
  };
}
