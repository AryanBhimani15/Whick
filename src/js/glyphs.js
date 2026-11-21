// Words that get a small picture beside them when "Glyphs" is on.
// One entry per line: emoji, then every word that maps to it.

const TABLE = `
👕 shirt shirts tshirt tee
👖 jean jeans denim pants
🚐 van vans truck
📿 necklace pendant chain
👤 you
💧 soaked wet drip dripping sweat sweating
🧥 coat jacket hoodie
👗 dress
👟 shoes sneakers kicks
🧢 cap hat
🏎️ lambo ferrari coupe whip porsche
🍾 bottle bottles
💵 bands racks guap bread
👜 bag bags purse
❤️ love loved lover lovers loving heart hearts beloved
💔 heartbreak heartbroken broken break breaking shattered
🔥 fire flame flames burn burning burned blaze ember embers hot heat
🌙 moon moonlight midnight lunar night tonight nights
☀️ sun sunshine sunlight sunny daylight sunrise
🌅 sunset dawn dusk horizon morning
⭐ star stars starlight starry
✨ shine shining sparkle magic glitter glow glowing shimmer beautiful pretty gorgeous
🌧️ rain raining rainy storm storms drizzle pouring
⛈️ thunder lightning
❄️ snow cold ice frozen freeze winter frost
🌊 ocean sea wave waves tide tides water river shore drown drowning
🌪️ wind hurricane tornado windy whirlwind
☁️ cloud clouds sky skies heaven heavens
🌈 rainbow colour colours color colors
🌹 rose roses flower flowers bloom blooming petals garden
🌲 tree trees forest woods
🏔️ mountain mountains hill hills climb
🌍 world earth planet globe
🌃 city cities town downtown skyline streets street night tonight nights
🏠 home house door
🚗 car cars drive driving ride road highway freeway wheels
✈️ fly flying plane flight wings
🚂 train tracks station
🚀 rocket space universe galaxy
⏰ time clock hour hours minute minutes forever always
📞 phone call calling telephone ring
💌 letter letters message
👀 eyes eye see look looking watch watching stare
👄 lips kiss kissed kissing mouth
🙌 hands hand hold holding touch
💃 dance dancing dancer
🎵 song songs music melody sing singing sang rhythm radio
🎸 guitar band rock
🥁 drum drums beat
🎹 piano keys
🎤 microphone voice stage
😭 cry crying cried tears tear weep
😊 smile smiling happy joy
😂 laugh laughing laughter
😴 sleep sleeping asleep dream dreams dreaming
😡 angry anger mad rage
😱 scared fear afraid scream screaming
🥶 shiver shivering chills
👻 ghost ghosts haunted haunt
😈 devil demons demon sin sinner
😇 angel angels halo
🙏 pray prayer praying faith god lord
👑 king queen crown royal
💎 diamond diamonds gold golden treasure jewel
💰 money cash rich dollars dollar paid pay
🍷 wine drink drinking drunk champagne whiskey
☕ coffee
🚬 smoke smoking cigarette
💊 pill pills medicine
🔫 gun guns shot shoot
⚔️ fight fighting war battle
🩸 blood bleed bleeding
💀 dead death die dying kill grave
🕊️ free freedom peace dove
🔒 locked lock chains cage prison
🔑 key
🪞 mirror reflection
🕯️ candle candles wick
💡 light lights bright
🌑 dark darkness shadow shadows black
🏃 run running ran runaway chase chasing
🚶 walk walking walked wander
🧠 mind think thinking thought thoughts memory memories remember
🗣️ say said talk talking speak words word
👂 hear listen listening sound
🤐 silence quiet silent secret secrets
💍 ring marry wedding
👶 baby babe child
👧 girl girls
👦 boy boys
👫 friends friend together
🐦 bird birds
🐺 wolf wolves
🦋 butterfly butterflies
🐍 snake
🦁 lion
🐎 horse horses
🍯 honey sweet sugar candy
🍒 cherry cherries
🍑 peach
🍓 strawberry
🧊 chill
🎉 party celebrate birthday
🎁 gift present
🏆 win winner winning champion
🎯 aim target
🎲 chance luck lucky gamble dice
🃏 game games play playing
📸 picture pictures photo photograph camera
📺 tv television screen movie movies
📖 book story stories page pages
✏️ write writing wrote
🗺️ map lost
🧭 north south east west
🚪 leave leaving gone goodbye
🔄 again repeat round around
⬆️ up high higher rise rising
⬇️ down low fall falling fell
💯 real true truth
❓ why what how who where question
🤝 promise trust swear
🙈 blind hide hiding
💪 strong stronger power strength
🫀 alive breathe breathing breath
🤒 sick pain hurt hurts hurting ache
🧨 bomb explode explosion bang
⚡ electric electricity energy shock
🧲 pull attraction
🕳️ hole empty hollow
🌌 infinite infinity endless
`;

const MAP = new Map();
for (const row of TABLE.trim().split('\n')) {
  const [emoji, ...words] = row.trim().split(/\s+/);
  for (const w of words) if (!MAP.has(w)) MAP.set(w, emoji);
}

/** The emoji for a word, or null. Tolerates punctuation and a dropped g (runnin'). */
export function glyphFor(word) {
  let w = word.toLowerCase().replace(/[’']/g, "'");
  if (/in'$/.test(w)) w = w.replace(/in'$/, 'ing');
  w = w.replace(/'s$/, '').replace(/[^a-z]/g, '');
  if (w.length < 3 && w !== 'tv') return null;
  return MAP.get(w) || (w.endsWith('s') ? MAP.get(w.slice(0, -1)) : null) || null;
}

export const glyphCount = MAP.size;
