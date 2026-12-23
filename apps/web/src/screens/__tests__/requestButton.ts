/** The one request button of /book. Its name is what the rider reads on it: the service and the price. */
export function getRequestButton(): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>('.booking-cta-button');
  if (!button) throw new Error('The booking has no request button');
  return button;
}
