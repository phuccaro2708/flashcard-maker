import type { CardInput } from '../shared/cards'

/** Written for this app, so visitors have something to study. Short answers suit typing; there are enough for multiple choice. */
export const SAMPLE_DECK: { name: string; cards: CardInput[] } = {
  name: 'Sample deck: space',
  cards: [
    { front: 'Which planet is closest to the Sun?', back: 'Mercury' },
    { front: 'Which planet is the largest in the Solar System?', back: 'Jupiter' },
    { front: 'Which planet has the hottest surface?', back: 'Venus' },
    { front: 'Which planet is known as the Red Planet?', back: 'Mars' },
    { front: 'What is the name of our galaxy?', back: 'Milky Way' },
    { front: 'Which gas makes up most of the Sun?', back: 'Hydrogen' },
    { front: 'Which force keeps the planets in orbit around the Sun?', back: 'Gravity' },
    { front: 'What do we call the path of a planet around a star?', back: 'Orbit' },
    { front: 'Earth turns once on its axis about every ____ hours.', back: '24' },
    { front: 'A ____ is a huge ball of hot gas that makes its own light.', back: 'star' },
    {
      front: 'Why does Earth have seasons?',
      back: "Earth's axis is tilted. During the year, each half of the planet leans towards the Sun and then away from it.",
    },
    {
      front: 'Why does the Moon seem to change shape during a month?',
      back: 'As the Moon travels around Earth, we see different amounts of its sunlit half.',
    },
  ],
}
