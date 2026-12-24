import type { DictationOptions, Voice, VoiceTarget } from '../hooks/useVoice';

type Props = {
  voice: Voice;
  target: VoiceTarget;
  inputId: string;
  label: string;
  disabled?: boolean;
  className?: string;
  options: () => DictationOptions;
};

export function MicButton({ voice, target, inputId, label, disabled, className = 'btn btn-icon mic', options }: Props) {
  const listening = voice.listening === target;
  return (
    <button
      className={className}
      type="button"
      data-mic={inputId}
      aria-label={listening ? 'Stop dictation' : label}
      aria-pressed={listening}
      hidden={!voice.supported}
      disabled={disabled}
      onClick={() => {
        if (!voice.isActive(target) && disabled) return;
        voice.toggle(target, options());
      }}
    >
      <span aria-hidden="true"></span>
    </button>
  );
}
