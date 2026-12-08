// the options: painters and musicians. photos are filed per artist, so keep the list short enough that two
// visitors can land on the same one. edit freely (keep names lowercase, plain letters; they are shown in capitals).
(function (root) {
  const ARTISTS = [
    // painters
    { name: 'pablo picasso', kind: 'painter' },
    { name: 'frida kahlo', kind: 'painter' },
    { name: 'vincent van gogh', kind: 'painter' },
    { name: 'claude monet', kind: 'painter' },
    { name: 'georgia okeeffe', kind: 'painter' },
    { name: 'jean-michel basquiat', kind: 'painter' },
    { name: 'mark rothko', kind: 'painter' },
    { name: 'hilma af klint', kind: 'painter' },
    { name: 'edvard munch', kind: 'painter' },
    { name: 'salvador dali', kind: 'painter' },
    { name: 'yayoi kusama', kind: 'painter' },
    { name: 'jackson pollock', kind: 'painter' },
    // musicians
    { name: 'miles davis', kind: 'musician' },
    { name: 'nina simone', kind: 'musician' },
    { name: 'david bowie', kind: 'musician' },
    { name: 'bjork', kind: 'musician' },
    { name: 'bob dylan', kind: 'musician' },
    { name: 'kendrick lamar', kind: 'musician' },
    { name: 'beyonce', kind: 'musician' },
    { name: 'jimi hendrix', kind: 'musician' },
    { name: 'joni mitchell', kind: 'musician' },
    { name: 'fela kuti', kind: 'musician' },
    { name: 'aphex twin', kind: 'musician' },
    { name: 'frank ocean', kind: 'musician' },
  ];
  if (typeof module !== 'undefined' && module.exports) module.exports = ARTISTS; else root.ARTISTS = ARTISTS;
})(typeof self !== 'undefined' ? self : this);
