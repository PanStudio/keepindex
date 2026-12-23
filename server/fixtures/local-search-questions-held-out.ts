import type { LocalQuestion } from './local-search-questions'

/**
 * Written before the search rules changed and never used to adjust them.
 * Keep it that way: when one of these fails, report it. Add new questions to
 * the tuning set instead.
 */
export const HELD_OUT_QUESTIONS: readonly LocalQuestion[] = [
  { ask: 'What do my notes say about MPI I/O performance?', expect: ['Checkpoint writes', 'Striping', 'Aggregators'] },
  { ask: 'Did I note anything about disk IO from many ranks?', expect: ['Checkpoint writes', 'Striping', 'Aggregators'] },
  { ask: 'What does my note on vitamin D recommend?', expect: ['Vitamin D'] },
  { ask: 'Which C# feature did I want to learn?', expect: ['Records in C#'] },
  { ask: 'what have I saved about C++ memory leaks', expect: ['Owning memory in C++'] },
  { ask: 'Remind me what the R script for the rainfall chart does', expect: ['Rainfall chart'] },
  { ask: 'What was plan B for the party?', expect: ['Party plan'] },
  { ask: 'Do I have notes on the knee X-ray?', expect: ['Knee X-ray'] },
  { ask: 'When does my passport expire?', expect: ['Passport'] },
  { ask: 'How much flour goes into the bread?', expect: ['Sourdough'] },
  { ask: 'What did the teacher say at the school meeting?', expect: ['School meeting'] },
  { ask: 'Where is the S3 bucket for backups?', expect: ['Backup job'] },
  { ask: 'Give me everything about the UI review', expect: ['Settings screen review'] },
  { ask: 'How long did it take me to learn parallel parking?', expect: ['Parallel parking'] },
  { ask: 'What do my notes say about beekeeping?', expect: [] },
  { ask: 'How should I repair the piano pedal?', expect: [] },
  { ask: 'What is the capital of Mongolia?', expect: [] },
  { ask: 'How do I train for a marathon?', expect: [] },
  { ask: 'What do my notes say about F#?', expect: [] },
  { ask: 'Who is the new mayor?', expect: [] },
]
