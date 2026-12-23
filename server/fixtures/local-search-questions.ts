/**
 * Invented notes and questions for judging local search. No real vault text,
 * person or path appears here.
 *
 * An answerable question passes when one of its `expect` notes is in the first
 * three results. A question with an empty `expect` passes when search returns
 * nothing, because no note is about it.
 */
export type LocalQuestion = { ask: string; expect: readonly string[] }

export const QUESTION_NOTES: Readonly<Record<string, string>> = {
  'Checkpoint writes': 'Parallel I/O for the checkpoint step was slow because every rank wrote its own file. One shared file with collective writes cut the time from 90 s to 22 s.',
  Striping: 'Parallel I/O depends on the stripe count. With 4 stripes we reached 2.1 GB/s, with 16 stripes 6.8 GB/s. More than 32 gave nothing. The MPI library was the same in every run.',
  Aggregators: 'In parallel I/O a few aggregator processes gather data from the ranks and write it to disk. Use one aggregator per node. Two per node made contention worse.',
  'Heating decision': 'We chose the heat pump over a new gas boiler. Running costs are close and the grant covers part of the price.',
  'Loft insulation': 'The loft needs 270 mm of insulation before the heat pump goes in. Booked for October.',
  Sourdough: '500 g flour, 360 g water, 100 g starter, 10 g salt. Four folds in the first two hours, then overnight in the fridge. This bread keeps for four days.',
  Tomatoes: 'Sowed in March, planted out in May. The plants by the south wall gave twice as much. Water at the base in the morning.',
  'Pointers in C': 'In C a pointer holds an address. Free every block once and set the pointer to NULL after. Arrays decay to pointers when passed to a function.',
  'Owning memory in C++': 'Prefer unique_ptr in C++ and reach for shared_ptr only when two owners are real. Leaks in C++ mostly came from raw new in constructors.',
  'Records in C#': 'C# records give value equality for free. Next feature to learn in C#: pattern matching on lists.',
  'Rainfall chart': 'The R script reads the rainfall table and draws one line per station. In R, set the axis limits before the legend.',
  'Channels in Go': 'The Go program hung because nobody read from the channel. Close the channel from the sender, never from the reader.',
  'Newsletter test': 'The A/B test ran for two weeks. The short subject line won with 31 percent opens against 24 percent.',
  'Vitamin D': 'The doctor suggested vitamin D from October to March, 20 micrograms a day with food.',
  'Kitchen signal': 'The 5G router works in the hall but the kitchen drops to 4G. Moving it to the shelf fixed most of it.',
  'Settings screen review': 'The UI review found three problems: the save button is too low, labels are grey on grey, and errors appear off screen.',
  'Assistants at work': 'The team may use AI for drafts and code review. Do not paste customer data into an AI tool. Ask the lead when unsure.',
  'Backup job': 'Backups go to the S3 bucket named winter-archive every night at two. Restore was tried in June and took 40 minutes.',
  'Motorcycle trip': 'Three days along the coast on the motorcycle. The lodge near the lighthouse was quiet. Fill up before the pass, the next station is far.',
  'Piano lessons': 'Scales for ten minutes, then the slow movement. The teacher wants the left hand softer.',
  'Parallel parking': 'It took six weekends to learn parallel parking. Line up the mirrors, turn when the rear wheel meets the bumper.',
  'Parallel bars': 'Parallel bars on Tuesday. Keep the shoulders down. Three sets, rest two minutes.',
  'Party plan': 'Plan A for the party is the garden. Plan B is the hall if it rains; the key is with the caretaker.',
  'Knee X-ray': 'The X-ray of the knee showed no fracture. Rest for two weeks and avoid stairs.',
  Passport: 'The passport expires on 14 August 2028. Renewal takes six weeks and needs two photos.',
  'School meeting': 'The class teacher said reading is going well and maths needs practice. The trip in May costs 40.',
  Lisbon: 'Portugal in spring: stay near the hill, not in the centre. The tram is packed after nine. The tile museum was the best morning.',
  'Household budget': 'Rent is the largest cost, then food. Cancelled two subscriptions, which saves 23 a month.',
  'Coffee grinder': 'Setting 14 for the filter, 6 for the moka pot. Clean the burrs every month.',
  'Bike chain': 'Clean the chain, dry it, one drop of oil per link. Replace it when the gauge drops in.',
  'How buildings learn': 'Buildings change in layers: site, structure, skin, services. Do not bury pipes where you cannot reach them.',
  'Launch meeting': 'Decided to ship on the second Monday. Dana owns the release checklist, Omar the announcement.',
}

/** Questions used while working on the search rules. */
export const TUNING_QUESTIONS: readonly LocalQuestion[] = [
  { ask: 'What do my notes say about parallel I/O?', expect: ['Checkpoint writes', 'Striping', 'Aggregators'] },
  { ask: 'parallel I/O', expect: ['Checkpoint writes', 'Striping', 'Aggregators'] },
  { ask: 'What do my notes say about sourdough?', expect: ['Sourdough'] },
  { ask: 'How do I make sourdough?', expect: ['Sourdough'] },
  { ask: 'What did I write about pointers in C?', expect: ['Pointers in C'] },
  { ask: 'Which smart pointer should I use in C++?', expect: ['Owning memory in C++'] },
  { ask: 'Have I got anything on C#?', expect: ['Records in C#'] },
  { ask: 'how do I draw a plot in R', expect: ['Rainfall chart'] },
  { ask: 'What did the A/B test show?', expect: ['Newsletter test'] },
  { ask: 'Is 5G better in the kitchen?', expect: ['Kitchen signal'] },
  { ask: 'What do we have on AI use at work?', expect: ['Assistants at work'] },
  { ask: 'Can you tell me about the heat pump?', expect: ['Heating decision', 'Loft insulation'] },
  { ask: 'Show me my notes about tomatoes', expect: ['Tomatoes'] },
  { ask: 'Why did the Go program hang?', expect: ['Channels in Go'] },
  { ask: 'How do I replace a carburetor gasket on my motorcycle?', expect: [] },
  { ask: 'What do my notes say about quantum entanglement?', expect: [] },
  { ask: 'Who won the chess tournament?', expect: [] },
  { ask: 'How do I file taxes in Portugal?', expect: [] },
  { ask: 'What do my notes say about Rust?', expect: [] },
  { ask: 'How much vitamin K do I need?', expect: [] },
  // One shared word is not a subject. An early version of the rules failed these.
  { ask: 'water bill', expect: [] },
  { ask: 'vitamin C dose', expect: [] },
  { ask: 'router password', expect: [] },
  { ask: 'learn guitar', expect: [] },
  { ask: 'museum jobs', expect: [] },
  { ask: 'What is the grant deadline?', expect: [] },
  { ask: 'How do I clean the oven?', expect: [] },
]
