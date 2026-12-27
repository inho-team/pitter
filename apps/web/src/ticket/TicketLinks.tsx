import { GitHubPullRequestUrl, type Ticket } from '@pitter/protocol'
export function TicketLinks({ ticket }: { ticket: Ticket | undefined }) {
  return (
    <>
      {' '}
      {ticket?.issue && (
        <a href={ticket.issue} target="_blank" rel="noreferrer">
          {ticket.issue}
        </a>
      )}
      {ticket?.link && GitHubPullRequestUrl.safeParse(ticket.link).success && (
        <a href={ticket.link} target="_blank" rel="noreferrer">
          {ticket.link}
        </a>
      )}
    </>
  )
}
