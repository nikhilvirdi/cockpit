export const analysisStream = 'application/vnd.cockpit.analysis+ndjson';

export const analysisStages = ['acquire', 'discover', 'javascript', 'python', 'go', 'java', 'c', 'build', 'transfer'] as const;
export type AnalysisStage = typeof analysisStages[number];
