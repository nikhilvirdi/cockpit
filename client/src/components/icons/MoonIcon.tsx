import { forwardRef, useCallback, useImperativeHandle } from 'react';
import { motion, useAnimation, type Variants } from 'motion/react';
import { MOON_PATH, MOON_ROTATION } from './themeIconConstants.ts';

export interface MoonIconHandle {
  startAnimation: () => void;
  stopAnimation: () => void;
}

export interface MoonIconProps {
  size?: number;
  className?: string;
}

const SVG_VARIANTS: Variants = MOON_ROTATION;

export const MoonIcon = forwardRef<MoonIconHandle, MoonIconProps>(function MoonIcon(
  { size = 20, className },
  ref
) {
  const controls = useAnimation();

  const startAnimation = useCallback(() => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    void controls.start('animate').then(() => {
      void controls.start('normal');
    });
  }, [controls]);

  const stopAnimation = useCallback(() => {
    void controls.start('normal');
  }, [controls]);

  useImperativeHandle(ref, () => ({
    startAnimation,
    stopAnimation,
  }));

  return (
    <motion.svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      variants={SVG_VARIANTS}
      initial="normal"
      animate={controls}
      onMouseEnter={startAnimation}
      onMouseLeave={stopAnimation}
    >
      <path d={MOON_PATH} />
    </motion.svg>
  );
});

export default MoonIcon;
