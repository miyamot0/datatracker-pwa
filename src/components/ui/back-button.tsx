import { useCallback, useEffect } from 'react';
import { ChevronLeft } from 'lucide-react';
import { Button } from './button';
import { useRouter } from '@tanstack/react-router';

let nextEscapeRegistrationId = 0;
let activeEscapeRegistration: { id: number; callback: () => void } | null = null;

function handleDocumentKeyDown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !activeEscapeRegistration) return;

  event.preventDefault();
  event.stopPropagation();
  activeEscapeRegistration.callback();
}

function registerEscapeHandler(callback: () => void) {
  const id = ++nextEscapeRegistrationId;

  if (!activeEscapeRegistration) {
    document.addEventListener('keydown', handleDocumentKeyDown);
  }

  activeEscapeRegistration = { id, callback };

  return () => {
    if (activeEscapeRegistration?.id !== id) return;

    activeEscapeRegistration = null;
    document.removeEventListener('keydown', handleDocumentKeyDown);
  };
}

type Props = {
  Label?: string;
  Silence?: boolean;
};

export default function BackButton({ Label, Silence }: Props) {
  const { history } = useRouter();

  const handleClick = useCallback((silence?: boolean) => {
    if (silence) return;

    history.go(-1);
  }, [history]);

  const handleEscape = useCallback(() => handleClick(Silence), [handleClick, Silence]);

  useEffect(() => registerEscapeHandler(handleEscape), [handleEscape]);

  return (
    <Button variant={'outline'} className="shadow" size={'sm'} onClick={() => handleClick()}>
      <ChevronLeft className="mr-2 h-4 w-4" />
      {Label ?? 'Back'}
    </Button>
  );
}
