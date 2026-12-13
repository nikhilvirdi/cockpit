import { forwardRef, useCallback, useImperativeHandle } from 'react';
import { motion, useAnimation, type Variants } from 'motion/react';
import { RAY_ANIMATION, SUN_CIRCLE, SUN_RAYS } from './themeIconConstants.ts';

export interface SunIconHandle {
  startAnimation: () => void;
  stopAnimation: () => void;
}

export interface SunIconProps {
  size?: number;
  className?: string;
}

const RAY_VARIANTS: Variants = RAY_ANIMATION;

export const SunIcon = forwardRef<SunIconHandle, SunIconProps>(function SunIcon(
  { size = 20, className },
  ref
) {
  const controls = useAnimation();

  const startAnimation = useCallback(() => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    void controls.start('animate');
  }, [controls]);

  const stopAnimation = useCallback(() => {
    void controls.start('normal');
  }, [controls]);

  useImperativeHandle(ref, () => ({
    startAnimation,
    stopAnimation,
  }));

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      onMouseEnter={startAnimation}
      onMouseLeave={stopAnimation}
    >
      <circle cx={SUN_CIRCLE.cx} cy={SUN_CIRCLE.cy} r={SUN_CIRCLE.r} />
      {SUN_RAYS.map((d, i) => (
        <motion.path
          key={d}
          d={d}
          custom={i}
          variants={RAY_VARIANTS}
          initial="normal"
          animate={controls}
        />
      ))}
    </svg>
  );
});

export default SunIcon;
