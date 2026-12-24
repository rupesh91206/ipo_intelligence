import { useEffect, useRef } from 'react';
import * as echarts from 'echarts';
import type { EChartsOption } from 'echarts';

interface EChartProps {
  option: EChartsOption;
  height?: number | string;
  isDark?: boolean;
  className?: string;
}

export default function EChart({ option, height = 280, isDark = false, className = '' }: EChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    if (chartRef.current) {
      chartRef.current.dispose();
    }

    const chart = echarts.init(el, isDark ? 'dark' : undefined, {
      renderer: 'canvas',
    });
    chartRef.current = chart;

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, [isDark]);

  useEffect(() => {
    if (!chartRef.current) return;
    const themedOption: EChartsOption = {
      backgroundColor: 'transparent',
      textStyle: {
        fontFamily: "'DM Sans', sans-serif",
      },
      ...option,
    };
    chartRef.current.setOption(themedOption, { notMerge: true });
  }, [option, isDark]);

  return (
    <div
      ref={containerRef}
      style={{ height: typeof height === 'number' ? `${height}px` : height, width: '100%' }}
      className={className}
    />
  );
}
