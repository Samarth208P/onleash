export function download(parts: string[], format: 'csv' | 'json', name: string) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(
    new Blob(parts, {
      type: format === 'csv' ? 'text/csv' : 'application/json',
    }),
  );
  link.href = url;
  link.download = name + '.' + format;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
