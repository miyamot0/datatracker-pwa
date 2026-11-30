import * as React from 'react';

import { cn } from '@/lib/utils';

const labelBaseClasses = 'text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70';

const Label = React.forwardRef<HTMLLabelElement, React.LabelHTMLAttributes<HTMLLabelElement>>(
  // generic wrapper: callers provide htmlFor or nest the control
  // eslint-disable-next-line jsx-a11y/label-has-associated-control
  ({ className, ...props }, ref) => <label ref={ref} className={cn(labelBaseClasses, className)} {...props} />,
);
Label.displayName = 'Label';

export { Label };
