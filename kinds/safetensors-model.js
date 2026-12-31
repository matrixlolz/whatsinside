const NUMBERS = {
  F64: 'numbers with a fraction, 8 bytes each',
  F32: 'numbers with a fraction, 4 bytes each',
  F16: 'numbers with a fraction, 2 bytes each',
  BF16: 'numbers with a fraction, 2 bytes each, made for AI',
  F8_E4M3: 'numbers with a fraction, 1 byte each',
  F8_E5M2: 'numbers with a fraction, 1 byte each',
  I64: 'whole numbers, 8 bytes each',
  I32: 'whole numbers, 4 bytes each',
  I16: 'whole numbers, 2 bytes each',
  I8: 'whole numbers, 1 byte each',
  U64: 'whole numbers, 8 bytes each',
  U32: 'whole numbers, 4 bytes each',
  U16: 'whole numbers, 2 bytes each',
  U8: 'whole numbers, 1 byte each',
  F8_E8M0: 'numbers with a fraction, 1 byte each',
  C64: 'complex numbers, 8 bytes each',
  BOOL: 'yes or no, 1 byte each',
}
const LONGEST = 100_000_000 // No description may be longer than this, says the format.

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const isTable = (table) => isObject(table) && typeof table.dtype === 'string' && Array.isArray(table.shape) && table.shape.every((size) => Number.isInteger(size) && size >= 0)

/** 7241732096 is hard to read. "7.2 billion" is nicer. */
const inWords = (count) => {
  for (const [size, word] of [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million']]) {
    if (count >= size) return `${(count / size).toFixed(1)} ${word}`
  }
  return count.toLocaleString('en')
}

export default {
  name: 'Safetensors model',
  names: ['*.safetensors'],
  spot: (f) => f.u32(4) === 0 && f.u32(0) > 2 && f.u32(0) <= f.size - 8 && f.has('{"', 8),
  shelf: 'AI models',
  story: 'An AI model, or a small add-on for one (a LoRA). People download such files to make pictures with programs like ComfyUI, or to run language models. Older kinds of model files could hide a program that starts when you open them. This one can only hold words and numbers, and that is why it is called safe.',
  tip: 'Only the start of the file is read here, so this works for huge models too.',
  sources: ['https://github.com/huggingface/safetensors#format', 'https://github.com/Stability-AI/ModelSpec', 'https://github.com/kohya-ss/sd-scripts/blob/main/train_network.py'],
  by: 'PhysBY',

  read(f, show) {
    const length = f.u64('Length of the description')
    if (length > LONGEST) f.stop('The description would be longer than 100 million bytes. That is not allowed, so this file is broken.')
    const text = f.text('Description', length, 'It names every table of numbers, its shape and its place in the file. The spaces at the end only fill it up.')
    let all
    try { all = JSON.parse(text) } catch { f.stop('The description can’t be read. The file is broken, or a part of it is missing.') }
    if (!isObject(all)) f.stop('The description is not a list of tables.')

    const { __metadata__: extra, ...rest } = all
    const notes = isObject(extra) ? extra : {}
    const kinds = new Map()
    const tables = []
    let size = 0
    for (const [name, table] of Object.entries(rest)) {
      if (!isTable(table)) f.stop(`The description of “${name.slice(0, 80)}” is broken.`)
      const count = table.shape.reduce((n, x) => n * x, 1)
      size += count
      kinds.set(table.dtype, (kinds.get(table.dtype) ?? 0) + count)
      tables.push([name, table.shape.join(' × ') || 'a single number', table.dtype])
    }
    if (f.left) f.bytes('The numbers', f.left, 'What the model has learned.')

    const mostly = [...kinds].sort((a, b) => b[1] - a[1])[0]?.[0]
    show.fact('Name', notes['modelspec.title'] || notes.ss_output_name)
    show.fact('Numbers in it', inWords(size))
    show.fact('Tables of numbers', tables.length.toLocaleString('en'))
    show.fact('Mostly stored as', mostly && (NUMBERS[mostly] ? `${mostly} (${NUMBERS[mostly]})` : mostly))
    show.fact('Family', notes['modelspec.architecture'])
    show.fact('Words that switch it on', notes['modelspec.trigger_phrase'])
    show.fact('How to use it', notes['modelspec.usage_hint'])
    show.fact('Made by', notes['modelspec.author'])
    show.fact('Licence', notes['modelspec.license'])
    if (notes.ss_dataset_dirs || notes.ss_datasets || notes.ss_tag_frequency) {
      show.fact('Careful', 'The notes tell how this model was trained. They can name the folders with the pictures, and the words that describe them.')
    }
    show.table('Notes', ['Name', 'Value'], Object.entries(notes).map(([name, value]) => [name, String(value).slice(0, 200)]))
    show.table('Tables of numbers', ['Name', 'Shape', 'Stored as'], tables)
  },

  samples: [
    {
      name: 'tiny-crab.safetensors',
      about: 'Sixteen numbers that mean nothing, put together for this page.',
      expect: ['crab.weight | 4 × 3 | F32', '16'],
      data: `gz:
H4sIAAAAAAACA2WOTYrCQBSE6whzBKl1I84YRRoxjQsvISG8mI7JQiPpJyISyFHmGC49ikfxD8FhalW1+D7qjFdOTNONV8lFJU1pTyzqZiNKy53SUPZa1g0t
D6VoqLahyj1bw1UjWf/gq3WpDyjX487TcjH8oWEo5bGWkRkmhk91XRTBa6BdDkw0Sd6GrJLwh/8ef/L/6WhiRuOkbV/vuxmAGHAx0MXA771fYuB633DAlwN6
Dhg4AFM4zG9G7HvY+AAAAA==`,
    },
    {
      name: 'tiny-crab-lora.safetensors',
      about: 'A small add-on for a picture model, with the notes that training programs write. Put together for this page.',
      expect: ['Name: Tiny crab style', 'Numbers in it: 17', 'Words that switch it on: tinycrab', 'Careful: The notes tell how', 'crab.alpha | a single number | F32'],
      data: `gz:
H4sIAAAAAAACCoVSOW+DMBSu+is6Is8mLVBlyOKqQ6QO3bI1keWAAavGUPtRiiKk3vfxl2vTKyhDPb3jO9578s72Vv9WiNKCA0sYMErRZIWMoWUNVQ1UsYKj
CQKhWhprtqQGWskRdhDFoSn1KU1EYSHhVxFYRlPNz2qu4taWV3PkeGaOJp6Nmecyl0RdZxlFmXBpKh6PQIB0VjNr1YO8H6s/DNNxLoDHUGsHNcCWkvuJSNPa
iFL5F9I/D/wlM3xXlpoN9bXIMq5plWvb/97J+QwdashLbbtNzsAIZUQyHEGKmKuef3w0Qx3utxs5N5qUjRo1XGQ5uCMm0FYOdzgNxu42OXPpSYj3Fxj1ty7T
1HAwtriHg/FiIFZX/0vt43BTKhjjKPzVYrLK2brENArXFDbpUYgjO0rned4luSLX5IbckjtyTx7II3kiz+SFvJI38k4+iP06B58EeC8oRAIAAA==`,
    },
  ],
}
