export default {
  name: 'GIMP brush',
  names: ['*.gbr'],
  starts: { at: 20, bytes: '47 49 4D 50' },
  spot: (f) => f.u32big(4) === 2,
  shelf: 'Pictures',
  story: 'When you drag a brush across a picture in GIMP, the free painting program, it stamps the same shape over and over. Artists share these little pictures as brush files. A grey brush takes the colour you pick. A colour brush brings its own paint.',
  tip: 'Open the file in GIMP to see a single dab. To make a row of separate stamps, turn up the spacing in the Brushes panel.',
  sources: ['https://developer.gimp.org/core/standards/gbr'],
  by: 'shoubuxiao45-lab',

  read(f, show) {
    f.big()
    const header = f.u32('Length of the header', 'In bytes, including the name.')
    const version = f.u32('Version')
    if (version !== 2) f.stop('Only version 2 of GIMP brushes can be read here.')
    const width = f.u32('Width', 'In dots.')
    const height = f.u32('Height', 'In dots.')
    const depth = f.pick('Bytes for each dot', 4, { 1: 'grey', 4: 'colour' })
    f.expect('Signature', 'GIMP')
    const spacing = f.u32('Spacing', 'Distance between dabs as a percentage of the brush width.')

    show.fact('Size', `${width} × ${height}`)
    show.fact('Spacing', `${spacing}% of the brush width`)
    if (header <= f.pos) f.stop('The header is too short to hold the brush name.')
    const name = f.text('Brush name', header - f.pos - 1)
    f.expect('End of the name', [0])
    show.fact('Name', name, { first: true })

    const dots = width * height
    if (!dots) f.stop('This brush has no dots.')
    if (dots > 24_000_000) f.stop('This brush is too big to draw here.')
    if (depth === 4) {
      const pixels = f.bytes('Colour dots', dots * 4, 'Red, green, blue and how solid each dot is.')
      show.picture('Brush', { width, height, pixels })
    } else if (depth === 1) {
      const ink = f.bytes('Paint for each dot', dots, '0 leaves the paper white. 255 covers it in black ink.')
      const pixels = new Uint8Array(dots * 4)
      for (let i = 0; i < dots; i++) {
        const at = i * 4
        pixels[at] = pixels[at + 1] = pixels[at + 2] = 255 - ink[i]
        pixels[at + 3] = 255
      }
      show.picture('Brush', { width, height, pixels })
    } else {
      f.stop('Only brushes with one or four bytes for each dot can be drawn here.')
    }
    if (f.left) f.unknown(f.left)
  },

  samples: [
    {
      name: 'crab.gbr',
      about: 'A small crab, drawn with a few lines of Python for this page.',
      expect: ['Name: Crab', 'Size: 24 × 24', 'Spacing: 25%', 'Brush (picture, 24 × 24)'],
      data: `gz:
H4sIAAAAAAACA2NgYFBkYGBgYmBgkIBiFndP3wAGBgZJ56LEJIZRMDjAhy7Z/yBMC3NgYpTagc0cdDFkOQkZhf8gjMs8ZDlc5tDafHzhQ4r5hMIZmxjM/Jse
WlgxNruJjUNcZmLDpKYDUswm1Q5yzCbFjlHzBzZ+6ZE+ibVntNYZBQDjKd6VIQkAAA==`,
    },
    {
      name: 'cafe.gbr',
      about: 'Three dots from bare paper to full ink. Made by hand for this page.',
      expect: ['Name: Café', 'Size: 3 × 1', 'Spacing: 100%', 'Brush (picture, 3 × 1)'],
      data: `hex:
        00 00 00 22  00 00 00 02  // header length and version
        00 00 00 03  00 00 00 01  // width and height
        00 00 00 01  47 49 4D 50  // grey, GIMP
        00 00 00 64  43 61 66 C3 A9 00  // spacing and name
        00 80 FF
      `,
    },
  ],
}
