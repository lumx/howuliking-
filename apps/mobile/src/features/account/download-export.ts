import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { DataExportsApi } from '@howuliking/api-client';
import { createApiConfiguration, isApiSessionCurrent } from '@/api';
import { withDataExportFile } from '@/data-export-cache';

export async function downloadExport(sessionId: string, id: string, token: string, controller: AbortController) {
  const current = () => !controller.signal.aborted && isApiSessionCurrent(sessionId);
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const sharingAvailable = await isAvailableAsync();
    if (!current()) return;
    if (!sharingAvailable) throw new Error('Open the app on your phone to save the ZIP.');
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 120_000);
    await withDataExportFile(async file => {
      const client = new DataExportsApi(createApiConfiguration({ sessionId }));
      const { raw } = await client.downloadDataExportRaw({ id, xDataExportToken: token }, { signal: controller.signal });
      const body = raw.body;
      if (!body) throw new Error('Couldn’t open the download. Try again.');
      await body.pipeTo(file.writableStream(), { signal: controller.signal });
      clearTimeout(timer);
      if (current()) {
        await shareAsync(file.uri, { mimeType: 'application/zip', UTI: 'public.zip-archive', dialogTitle: 'Save your data ZIP' });
      }
    });
  } catch (cause) {
    if (timedOut && isApiSessionCurrent(sessionId)) throw new Error('The download timed out. Try again.');
    if (current()) throw cause;
  } finally {
    clearTimeout(timer);
  }
}
