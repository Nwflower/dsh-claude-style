/**
 * Rule precedence, boundary guards and vendor coverage in the shipped copy
 * document (D5, D79).
 *
 * @capability model-copy
 * @features model
 * @risk Model rules misclassify third-party models, lose vendor copy to generic fallbacks, or hide copy because brand and family tables disagree.
 */
import { expect, test } from 'vitest'
import { MODEL_COPY_DOCUMENT as document, indexModelCopy, resolveModelBrand, resolveModelCopy } from '@dsh-claude-style/client/pure'

const index = indexModelCopy(document)
const familyText = (match: string) => {
  const rule = document.families.find((entry) => entry.match === match)
  expect(rule, `missing family rule ${match}`).toBeDefined()
  return rule!.text
}

test('Nano Banana and Gemini 4 elemental lines resolve before generic Gemini copy', () => {
  expect(resolveModelBrand(index, 'gemini-nano-banana-2.1', 'Gemini Nano Banana 2.1')).toBe('nanobanana')
  expect(resolveModelCopy(index, 'google', 'gemini-nano-banana-2.1', '')).toEqual(familyText('nano-?banana'))
  expect(resolveModelCopy(index, 'google', 'gemini-4-carbon', '')).toEqual(familyText('gemini.*carbon'))
  expect(resolveModelCopy(index, 'google', 'gemini-4-neon', '')).toEqual(familyText('gemini.*neon'))
  expect(resolveModelCopy(index, 'google', 'gemini-4-hydrogen', '')).toEqual(familyText('gemini.*hydrogen'))
  expect(resolveModelCopy(index, 'google', 'gemini-4-argon', '')).toEqual(familyText('gemini.*argon'))
})

test('GPT-6 Terra, GPT image models, GPT-5.4 mini/nano and Codex resolve cleanly', () => {
  expect(resolveModelCopy(index, 'openai', 'gpt-6.1-terra', '')).toEqual(familyText('gpt.*terra'))
  expect(resolveModelCopy(index, 'openai', 'gpt-5.6-terra', '')).toEqual(familyText('gpt.*terra'))
  expect(resolveModelCopy(index, 'openai', 'gpt-5.4-image-2', '')).toEqual(familyText('gpt.*image|chatgpt.*image'))
  expect(resolveModelCopy(index, 'openai', 'gpt-5.4-mini', '')).toEqual(familyText('gpt[._-]?5[._-]?4.*(mini|nano)'))
  expect(resolveModelCopy(index, 'openai', 'gpt-5.4', '')).toEqual(familyText('gpt[._-]?5[._-]?4(?!\\d)'))
  expect(resolveModelBrand(index, 'codex-mini', 'Codex Mini')).toBe('openai')
  expect(resolveModelCopy(index, 'openai', 'codex-mini', '')).toEqual(familyText('codex'))
})

test('Short aliases stay bounded and do not claim third-party models', () => {
  for (const id of ['bge-m3', 'bge-reranker-v2-m3', 'humain-m3-preview', 'baichuan-m2-32b', 'midm-k-3.0-pro']) {
    expect(resolveModelBrand(index, id, '')).toBeNull()
  }
  expect(resolveModelBrand(index, 'qwen3.8-27b-kimiko', '')).toBe('qwen')
  expect(resolveModelCopy(index, 'qwen', 'qwen3.8-27b-kimiko', '')).toEqual(familyText('qwen.*[-_]([0-9](\\.\\d+)?|[12]\\d|3[0-2])b($|[^a-z])'))

  expect(resolveModelBrand(index, 'cn:m3', '')).toBe('minimax')
  expect(resolveModelCopy(index, '', 'minimax-m-3-0', '')).toEqual(familyText('minimax.*m[._-]?3|(^|[:/])m3($|[._-])'))
  expect(resolveModelBrand(index, 'm2-her', '')).toBe('minimax')
  expect(resolveModelCopy(index, '', 'm2-her', '')).toEqual(familyText('minimax|(^|[:/])m2($|[._-])'))

  expect(resolveModelBrand(index, 'kimi-k3p1-pro', '')).toBe('kimi')
  expect(resolveModelCopy(index, '', 'kimi-k3p1-pro', '')).toEqual(familyText('(^|[^a-z0-9])kimi.*k3[._p-]?1(?!\\d)|(^|[^a-z0-9])k3[._p-]?1(?!\\d)'))
  expect(resolveModelBrand(index, 'morph-kimik3', '')).toBe('kimi')
  expect(resolveModelCopy(index, '', 'morph-kimik3', '')).toEqual(familyText('(^|[^a-z0-9])kimi.*k-?3(?![._p]?\\d)|(^|[^a-z0-9])k3(?![._p]?\\d)($|[^0-9a-z])'))
  expect(resolveModelCopy(index, '', 'glm-5p3-flash', '')).toEqual(familyText('glm[._-]?5[._p-]?3.*flash'))
})

test('Kimi K3.2 Flash reads its own multimodal copy and K3 stays on its own generation', () => {
  const k32Text = familyText('(^|[^a-z0-9])kimi.*k3[._p-]?2(?!\\d).*flash|(^|[^a-z0-9])k3[._p-]?2(?!\\d).*flash')
  const k3Text = familyText('(^|[^a-z0-9])kimi.*k-?3(?![._p]?\\d)|(^|[^a-z0-9])k3(?![._p]?\\d)($|[^0-9a-z])')
  expect(k32Text).not.toEqual(k3Text)
  for (const id of ['kimi-k3.2-flash', 'k3.2-flash', 'cn:k3.2-flash', 'kimi-k3p2-flash']) {
    expect(resolveModelBrand(index, id, '')).toBe('kimi')
    expect(resolveModelCopy(index, '', id, '')).toEqual(k32Text)
  }
  expect(resolveModelCopy(index, '', 'kmodel', 'Kimi K3.2 Flash')).toEqual(k32Text)
  expect(resolveModelCopy(index, '', 'kimi-k3.2-pro', '')).toEqual(familyText('(^|[^a-z0-9])kimi($|[^a-z]|k\\d)'))
  expect(resolveModelCopy(index, '', 'k3.2-pro', '')).toEqual(document.tiers[1].text)
  expect(resolveModelCopy(index, '', 'midm-k-3.2-flash', '')).toEqual(document.tiers[0].text)
  for (const id of ['kimi-k3', 'k3', 'cn:k3', 'k3-256k', 'kimi-k3-fast']) {
    expect(resolveModelCopy(index, '', id, '')).toEqual(k3Text)
  }
  expect(resolveModelCopy(index, '', 'kimi-k3.1-pro', '')).toEqual(familyText('(^|[^a-z0-9])kimi.*k3[._p-]?1(?!\\d)|(^|[^a-z0-9])k3[._p-]?1(?!\\d)'))
})

test('Distilled third-party models keep their own base family', () => {
  expect(resolveModelBrand(index, 'gemma-4-31b-claude-4.6-opus-reasoning-distilled', '')).toBe('gemma')
  expect(resolveModelCopy(index, '', 'gemma-4-31b-claude-4.6-opus-reasoning-distilled', '')).toEqual(familyText('gemma'))
  expect(resolveModelBrand(index, 'qwen3.5-27b-claude-4.6-opus-reasoning-distilled-derestricted', '')).toBe('qwen')
  expect(resolveModelCopy(index, '', 'deepseek-v4-pro-qwen3.5-9b-uncensored-heretic', '')).toEqual(familyText('deepseek'))
})

test('Vendor lines with brand marks carry matching family copy and compact size rules stay bounded', () => {
  expect(resolveModelCopy(index, '', 'mimo-v2.5-pro', '')).toEqual(familyText('mimo'))
  expect(resolveModelCopy(index, '', 'mimo-v2-6-flash', '')).toEqual(familyText('mimo.*(flash|lite)'))
  expect(resolveModelCopy(index, '', 'longcat-2.5', '')).toEqual(familyText('longcat'))
  expect(resolveModelCopy(index, '', 'beam-1.0-501b-a23b', '')).toEqual(familyText('(^|[^a-z0-9])beam($|[^a-z0-9])'))
  expect(resolveModelCopy(index, '', 'hy-mt2-30b-a3b', '')).toEqual(familyText('(^|[^a-z0-9])hy-?mt|hunyuan.*mt'))
  expect(resolveModelCopy(index, '', 'muse-spark-open-816b-a42b', '')).toEqual(familyText('muse-spark.*open'))
  expect(resolveModelCopy(index, '', 'mercury-coder-small', '')).toEqual(familyText('mercury.*coder'))
  expect(resolveModelCopy(index, '', 'mercury-edit-2', '')).toEqual(familyText('mercury|inception'))
  expect(resolveModelCopy(index, '', 'grok-4-1-fast-non-reasoning', '')).toEqual(familyText('grok[._-]?4.*(non-reasoning|fast)'))
  expect(resolveModelCopy(index, '', 'qwen-4-max', '')).toEqual(familyText('qwen[._-]?4(?!\\d).*max'))
  expect(resolveModelCopy(index, '', 'qwen-2.5-72b-instruct', '')).toEqual(familyText('qwen'))
  expect(resolveModelCopy(index, '', 'custom-405b', '')).toBeNull()
})

test('Extended sub-lines and added long-tail vendors resolve with their own lockups and copy', () => {
  expect(resolveModelBrand(index, 'devstral-2-123b-instruct-2512', '')).toBe('mistral')
  expect(resolveModelCopy(index, '', 'devstral-2-123b-instruct-2512', '')).toEqual(familyText('devstral'))
  expect(resolveModelBrand(index, 'ministral-14b', '')).toBe('mistral')
  expect(resolveModelCopy(index, '', 'pixtral-large-2502', '')).toEqual(familyText('pixtral'))
  expect(resolveModelCopy(index, '', 'voxtral-small-2507', '')).toEqual(familyText('voxtral'))
  expect(resolveModelCopy(index, '', 'mixtral-8x22b-instruct', '')).toEqual(familyText('mixtral'))

  expect(resolveModelBrand(index, 'muse-ember-1.0', '')).toBe('meta')
  expect(resolveModelCopy(index, '', 'muse-glimmer-30b', '')).toEqual(familyText('muse-(ember|glimmer)'))
  expect(resolveModelBrand(index, 'mai-code-2', '')).toBe('microsoft')
  expect(resolveModelCopy(index, '', 'mai-code-2', '')).toEqual(familyText('(^|[^a-z0-9])mai-?code'))
  expect(resolveModelBrand(index, 'qwq-32b', '')).toBe('qwen')
  expect(resolveModelCopy(index, '', 'qwq-32b', '')).toEqual(familyText('(^|[^a-z0-9])qwq($|[^a-z0-9])'))

  expect(resolveModelBrand(index, 'nemotron-3-120b-a12b', '')).toBe('nvidia')
  expect(resolveModelCopy(index, '', 'nemotron-3-120b-a12b', '')).toEqual(familyText('nemotron'))
  expect(resolveModelBrand(index, 'ling-3.0-flash', '')).toBe('ling')
  expect(resolveModelCopy(index, '', 'ling-3.0-flash', '')).toEqual(familyText('(^|[^a-z0-9])(ling[._-]?\\d|bailing|ant-?ling)'))
  expect(resolveModelBrand(index, 'inkling-2-mini', '')).toBe('thinkingmachines')
  expect(resolveModelCopy(index, '', 'inkling-2-mini', '')).toEqual(familyText('(^|[^a-z0-9])inkling($|[^a-z0-9])'))
  expect(resolveModelBrand(index, 'fugu-ultra', '')).toBe('sakana')
  expect(resolveModelCopy(index, '', 'fugu-ultra', '')).toEqual(familyText('(^|[^a-z0-9])fugu($|[^a-z0-9])|sakana'))
  expect(resolveModelBrand(index, 'solar-pro3', '')).toBe('upstage')
  expect(resolveModelBrand(index, 'lfm-3-1.7b', '')).toBe('liquid')
  expect(resolveModelBrand(index, 'jamba-large', '')).toBe('ai21')
  expect(resolveModelBrand(index, 'spark-x2.5', '')).toBe('spark')
  expect(resolveModelBrand(index, 'gpt-5.3-codex-spark', '')).toBe('openai')
  expect(resolveModelBrand(index, 'muse-spark-1.3', '')).toBe('meta')
  expect(resolveModelBrand(index, 'granite-4.2-8b', '')).toBe('ibm')
  expect(resolveModelBrand(index, 'openpangu-2.0-pro', '')).toBe('huawei')
  expect(resolveModelBrand(index, 'kat-coder-v2.5', '')).toBe('kwaikat')
  expect(resolveModelBrand(index, 'apodex-1.1', '')).toBe('apodex')
  expect(resolveModelBrand(index, 'motif-3', '')).toBe('motif')
})
