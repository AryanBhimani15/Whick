// Moving covers for the Cover style. Each entry names a video file in this
// folder and says which songs it belongs to. A song matches when its album
// name matches, or when its artist matches and its title is in `tracks`
// (some players don't report the album). Everything else gets the drawn disc.
//
// To add one: put an H.264 .mp4 (or .webm) in this folder, add an entry
// below, and rebuild the app.

export const COVERS = [
  {
    file: 'beerbongs-and-bentleys.mp4',
    album: 'beerbongs & bentleys',
    artist: 'Post Malone',
    tracks: [
      'Paranoid',
      'Spoil My Night',
      'Rich & Sad',
      'Zack and Codeine',
      "Takin' Shots",
      'rockstar',
      'Over Now',
      'Psycho',
      'Better Now',
      'Ball For Me',
      'Otherside',
      'Stay',
      'Blame It On Me',
      'Same Bitches',
      'Jonestown (Interlude)',
      '92 Explorer',
      'Candy Paint',
      'Sugar Wraith',
    ],
  },
];
