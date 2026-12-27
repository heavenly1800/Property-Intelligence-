/** Home-page display preferences only; source metrics remain intact. */
export type DashboardMetric = { title: string; value: string | number; attention?: boolean };

export function visibleDashboardMetrics(metrics: readonly DashboardMetric[]) {
  return metrics.filter(metric => metric.value !== 0);
}

export function visibleStageCounts(stages: Readonly<Record<string, number>>) {
  return Object.entries(stages).filter(([, count]) => count !== 0);
}
