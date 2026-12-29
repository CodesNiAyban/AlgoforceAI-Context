declare module 'react-speech-recognition' {
  export interface SpeechRecognitionOptions {
    commands?: Array<{
      command: string | string[] | RegExp;
      callback: (command: string) => void;
      matchInterim?: boolean;
      isFuzzyMatch?: boolean;
      fuzzyMatchingThreshold?: number;
      bestMatchOnly?: boolean;
    }>;
    transcribing?: boolean;
    clearTranscriptOnListen?: boolean;
  }

  export interface UseSpeechRecognitionReturn {
    transcript: string;
    listening: boolean;
    resetTranscript: () => void;
    browserSupportsSpeechRecognition: boolean;
  }

  export function useSpeechRecognition(options?: SpeechRecognitionOptions): UseSpeechRecognitionReturn;

  const SpeechRecognition: {
    startListening: (options?: { continuous?: boolean; language?: string }) => void;
    stopListening: () => void;
    abortListening: () => void;
  };

  export default SpeechRecognition;
} 