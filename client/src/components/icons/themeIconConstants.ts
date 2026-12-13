export const SUN_RAYS = [
  'M12 3V5.25',
  'M18.364 5.63604L16.773 7.22703',
  'M21 12H18.75',
  'M18.364 18.364L16.773 16.773',
  'M12 18.75V21',
  'M7.22703 16.773L5.63604 18.364',
  'M5.25 12H3',
  'M7.22703 7.22703L5.63604 5.63604',
] as const;

export const MOON_PATH = 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z' as const;

export const SUN_CIRCLE = {
  cx: 12,
  cy: 12,
  r: 3.75,
} as const;

export const RAY_ANIMATION = {
  normal: { opacity: 1 },
  animate: (i: number) => ({
    opacity: [0, 1],
    transition: { delay: i * 0.1, duration: 0.3 },
  }),
};

export const MOON_ROTATION = {
  normal: { rotate: 0 },
  animate: {
    rotate: [0, -10, 10, -5, 5, 0],
    transition: { duration: 1.2, ease: 'easeInOut' as const },
  },
};
