type Props = { id: string; url: string | null; initials: string; hidden?: boolean };

export function Avatar({ id, url, initials, hidden }: Props) {
  return (
    <span id={id} className="profile-avatar" aria-hidden="true" hidden={hidden}>
      {url ? <img alt="" src={url} /> : initials}
    </span>
  );
}
