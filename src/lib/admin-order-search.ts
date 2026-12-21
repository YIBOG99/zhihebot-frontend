// Escape LIKE wildcards separately from the PostgREST .or() expression.
export function orderContains(value: string) {
  return '%' + value.replace(/[\\%_]/g, '\\$&') + '%';
}

export function adminOrderFilter(keyword: string) {
  const like = JSON.stringify(orderContains(keyword));
  const fields = ['id.ilike.' + like, 'contact_email.ilike.' + like];
  if (/^[+\d\s()-]+$/.test(keyword) && /\d/.test(keyword)) {
    const digits = keyword.replace(/\D/g, '').replace(/^86(?=1\d{10}$)/, '');
    // Only digits enter the regex. Ignore formatting in stored phone numbers.
    fields.push('contact_phone.match.' + digits.split('').join('[^0-9]*'));
  } else {
    fields.push('contact_phone.ilike.' + like);
  }
  return fields.join(',');
}
