import { GitHubIssueUrl, GitHubPullRequestUrl, type Ticket } from '@pitter/protocol'
export function TicketLinks({ ticket, includeComments }: { ticket: Ticket | undefined; includeComments?: boolean }) {
  const links = new Set([ticket?.link, ...(includeComments ? (ticket?.comments ?? []).map((c) => c.body) : [])])

  return (
    <>
      {ticket?.issue && GitHubIssueUrl.safeParse(ticket.issue).success && (
        <a href={ticket.issue} target="_blank" rel="noreferrer">
          {ticket.issue}
        </a>
      )}
      {[...links].map((link) =>
        link && GitHubPullRequestUrl.safeParse(link).success ? (
          <a
            key={link}
            href={link}
            target="_blank"
            rel="noreferrer"
            style={{ display: 'block', overflowWrap: 'anywhere' }}
          >
            {link}
          </a>
        ) : null,
      )}
    </>
  )
}
