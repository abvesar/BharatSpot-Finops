interface AlertBannerProps {
  message: string;
}

export function AlertBanner({ message }: AlertBannerProps) {
  return (
    <div role="alert" className="error-banner">
      <span aria-hidden="true">!</span>
      <span>{message}</span>
    </div>
  );
}
