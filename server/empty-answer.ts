/**
 * What to tell the person when a model finishes without an answer, and what
 * they can do about it. KeepIndex asks for thinking only on the Deep tier, so
 * advice to turn it off here would send everyone else looking for a switch that
 * is not there: those models think because of how they are served.
 */
export function emptyAnswerMessage(input: { model: string | null | undefined; thought: boolean; thinkingRequested: boolean }): string {
  const model = input.model?.trim() || 'The model'
  if (!input.thought) return `${model} returned an empty answer. Ask again, or choose another model in Settings.`
  if (input.thinkingRequested) {
    return `${model} spent its whole reply thinking and gave no answer. Ask again with "Selected model" instead of "Deep thinking", or choose another model in Settings.`
  }
  return `${model} spent its whole reply thinking and gave no answer, although KeepIndex asked it not to think. Choose another model in Settings, or turn thinking off where this model runs.`
}
