/// <reference types="vite/client" />
import 'react';

declare module 'react' {
  // the pages set CSS variables from code
  interface CSSProperties { [name: `--${string}`]: string | number | undefined }
}

declare global {
  interface Window { webkitAudioContext?: typeof AudioContext }
}
