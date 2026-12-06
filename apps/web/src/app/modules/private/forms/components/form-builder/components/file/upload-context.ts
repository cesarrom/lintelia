import { createContext } from 'react';

/** A form sent to a client as a request: its files are uploaded, scanned and cleaned like any document of a request. */
export const FormUploadContext = createContext<{ taskId: string } | null>(null);
