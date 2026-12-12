const { hash, normalizeEmail, announcementToken } = require('./security');
const { announcementEmail } = require('./presentation');

const failure = code => Object.assign(new Error(code), { code });

async function find(client, partitionKey, rowKey) {
  try {
    return await client.getEntity(partitionKey, rowKey);
  } catch (error) {
    if (error.statusCode === 404) return null;
    throw error;
  }
}

async function createOnce(client, entity) {
  try {
    await client.createEntity(entity);
    return true;
  } catch (error) {
    if (error.statusCode === 409) return false;
    throw error;
  }
}

async function sendAnnouncement({ post, table, sender, senderAddress, publicBaseUrl }) {
  const base = new URL(publicBaseUrl);
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash
    || base.pathname !== '/') throw failure('InvalidPublicBaseUrl');
  if (!normalizeEmail(senderAddress)) throw failure('InvalidSenderAddress');
  const partitionKey = `post-${hash(post.url)}`;
  const fingerprint = hash(post.html);
  await createOnce(table, {
    partitionKey, rowKey: 'campaign', fingerprint, createdAt: Date.now()
  });
  const campaign = await table.getEntity(partitionKey, 'campaign');
  if (campaign.fingerprint !== fingerprint) throw failure('CampaignContentChanged');
  const counts = { accepted: 0, skipped: 0, previouslyAccepted: 0 };
  let blocked = 0;
  for await (const candidate of table.listEntities({
    queryOptions: { filter: "PartitionKey eq 'subscriber' and status eq 'active'" }
  })) {
    if (candidate.confirmedAt > campaign.createdAt) continue;
    const previous = await find(table, partitionKey, candidate.rowKey);
    if (previous) {
      if (previous.status === 'accepted') counts.previouslyAccepted++;
      else if (previous.status === 'skipped') counts.skipped++;
      else blocked++;
      continue;
    }
    if (counts.accepted >= 100) throw failure('CampaignRunLimitReached');
    const claimed = await createOnce(table, {
      partitionKey, rowKey: candidate.rowKey, status: 'sending', claimedAt: Date.now()
    });
    if (!claimed) throw failure('ConcurrentCampaignRun');
    const claim = await table.getEntity(partitionKey, candidate.rowKey);
    // Recheck consent after the durable claim, immediately before contacting ACS.
    const subscriber = await find(table, 'subscriber', candidate.rowKey);
    if (!subscriber || subscriber.status !== 'active' || subscriber.confirmedAt > campaign.createdAt) {
      await table.updateEntity({ partitionKey, rowKey: candidate.rowKey, status: 'skipped' },
        'Merge', { etag: claim.etag });
      counts.skipped++;
      continue;
    }
    if (typeof subscriber.confirmedAt !== 'number' || !Number.isFinite(subscriber.confirmedAt)
      || typeof subscriber.email !== 'string'
      || normalizeEmail(subscriber.email) !== subscriber.email) throw failure('InvalidSubscriberState');
    const token = announcementToken(subscriber.unsubscribeHash, subscriber.rowKey);
    const unsubscribe = `${base.origin}/api/unsubscribe?id=${subscriber.rowKey}&token=${token}`;
    // Never automatically resend a claimed delivery: even an SDK timeout may have sent it.
    const operation = await sender.beginSend({
      senderAddress,
      recipients: { to: [{ address: subscriber.email }] },
      content: announcementEmail(post, unsubscribe)
    }, { abortSignal: AbortSignal.timeout(60000) });
    const result = await operation.pollUntilDone({ abortSignal: AbortSignal.timeout(60000) });
    if (result.status !== 'Succeeded' || typeof result.id !== 'string' || !result.id) {
      throw failure('AnnouncementSendUncertain');
    }
    await table.updateEntity({
      partitionKey, rowKey: candidate.rowKey, status: 'accepted',
      operationId: result.id, acceptedAt: Date.now()
    }, 'Merge', { etag: claim.etag });
    counts.accepted++;
  }
  if (blocked) throw failure('CampaignNeedsReconciliation');
  return counts;
}

module.exports = { sendAnnouncement };
