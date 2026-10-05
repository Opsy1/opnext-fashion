export const normalizeCategoryName = (value: string) => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();

export const categoryDocumentId = (value: string) => normalizeCategoryName(value)
  .normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-|-$/g, '');
