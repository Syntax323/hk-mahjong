// Scoring sheet content (VMC HKMJ Cheat Sheet 1.3 Modern) for the in-game reference.
// `sub: true` = indented on the sheet: replaces its parent feature.
export const RULE_SECTIONS = [
  { title: 'Win Actions', items: [
    ['1', 'Self-Pick 自摸', 'You select your winning tile from the wall.'],
    ['2', 'Win by Kong Replacement 槓上開花', 'The winning tile is a replacement tile due to calling a Kong.', 1],
    ['9', 'Double Kong Replacement 槓上槓', 'Call a Kong, call a second Kong using the replacement tile, then win on the second replacement.', 2],
    ['1', 'Concealed Hand 門前清', 'You did not take any tiles from other players (concealed kongs are fine; still counts when winning on a discard).'],
    ['1', 'Robbing the Kong 搶槓', 'You win by interrupting another player upgrading a Pong to a Kong using your winning tile.'],
    ['1', 'Last Tile 海底', 'Your winning tile was the last tile in the wall or the last discard.'],
  ] },
  { title: 'Single Set Type Hands', items: [
    ['1', 'All Sequences 平糊', 'All sets are sequences.'],
    ['3', 'All Triplets 對對糊', 'All sets are triplets.'],
    ['8', 'All Concealed Triplets 四暗刻', 'All sets are triplets and no tiles taken from other players. The winning tile must complete the pair (unless self-picked).', 1],
    ['13', 'All Quadruplets 四槓子', 'All four sets are quadruplets.', 1],
  ] },
  { title: 'Special Tile Hands', items: [
    ['1×', 'Dragon 三元牌', 'A triplet of dragon tiles. Score for each triplet.'],
    ['5', 'Small Three Dragons 小三元', 'Two dragon triplets and a pair of the third dragon.', 1],
    ['8', 'Big Three Dragons 大三元', 'Three dragon triplets.', 1],
    ['1×', 'Round Wind 圈風 / Seat Wind 門風', 'A triplet of the round wind or your seat wind. Both = 2 Fan.'],
    ['6', 'Small Four Winds 小四喜', 'Three wind triplets and a pair of the fourth wind.', 1],
    ['13', 'Big Four Winds 大四喜', 'Four wind triplets.', 1],
    ['3', 'Mixed Flush 混一色', 'Only one suit plus honours.'],
    ['7', 'Full Flush 清一色', 'Only one suit.', 1],
    ['4', 'Mixed Terminals 混么九', 'Only ones, nines and honours. Includes the 3 Fan from All Triplets.'],
    ['13', 'All Terminals 清幺九', 'Only ones and nines. Includes All Triplets.', 1],
    ['10', 'All Honours 字一色', 'Only honour tiles. Includes All Triplets.', 1],
  ] },
  { title: 'Flowers and Seasons', items: [
    ['1', 'No Flowers or Seasons 無花', 'You have no flowers or seasons.'],
    ['1×', 'Seat Flower or Season 正花', '1 Fan for each flower or season of your seat number (East 1, South 2, West 3, North 4).'],
    ['2', 'All Flowers or All Seasons 一檯花', 'All four flowers or all four seasons (each set).'],
    ['3', 'Seven Flowers 花糊', 'You may win immediately upon declaring your 7th flower tile.'],
    ['8', 'Eight Flowers 大花糊', 'You may win immediately upon declaring your 8th flower tile.'],
  ] },
  { title: 'Special Hands', items: [
    ['13', 'Blessing of Heaven 天糊', 'As dealer, your beginning hand wins.'],
    ['13', 'Blessing of Earth 地糊', "As non-dealer, you win using the dealer's first discard."],
    ['13', 'Blessing of Man 人糊', 'As non-dealer, you win on your first turn with a self-pick.'],
    ['13', 'Nine Gates 九蓮寶燈', '1112345678999 of a single suit, plus a 14th tile of the same suit.'],
    ['13', 'Thirteen Orphans 十三么', 'One of each one, nine, wind and dragon, plus a 14th matching one of them.'],
  ] },
];

export const RULE_NOTES = [
  'Total Fan is the sum of all matching features. Indented features replace their parent (e.g. Full Flush replaces Mixed Flush).',
  'Triplets and quadruplets are interchangeable unless stated.',
  'Payment (New Style, discarder pays all): self-pick — everyone pays the table amount; win on a discard — only the discarder pays, at 2×.',
  'East (dealer) pays 2× and receives 2× when winning. 13+ Fan is the limit (384 points).',
  'Minimum Fan: you cannot declare a win unless your hand meets the table minimum (set in game options).',
  'Short-handed tables (this game’s own variants, not from the club sheets): 3 players removes Characters 2–8; 2 players also removes Dots 2–8. Neither has Seung (chow). Seats are East/South(/West), fan and payments are unchanged, and a self-pick is paid by everyone else at the table.',
  'Dealer stays on a dealer win or a draw; otherwise the deal passes to the right. A round ends when the deal returns to the initial dealer.',
];
