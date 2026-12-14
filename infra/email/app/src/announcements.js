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

async function sendAnnouncement({ post, table, sender, senderAddress, publicBaseUrl, testEmail }) {
  const hasTestRecipient = testEmail !== undefined && testEmail !== '';
  const recipient = hasTestRecipient ? normalizeEmail(testEmail) : null;
  if (hasTestRecipient && !recipient) throw failure('InvalidTestRecipient');
  const base = new URL(publicBaseUrl);
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash
    || base.pathname !== '/') throw failure('InvalidPublicBaseUrl');
  if (!normalizeEmail(senderAddress)) throw failure('InvalidSenderAddress');
  const partitionKey = `post-${hash(post.url)}`;
  await createOnce(table, {
    partitionKey, rowKey: 'campaign', createdAt: Date.now()
  });
  const campaign = await table.getEntity(partitionKey, 'campaign');
  const counts = { accepted: 0, skipped: 0 };
  let blocked = 0;
  const filter = recipient
    ? `PartitionKey eq 'subscriber' and RowKey eq '${hash(recipient)}' and status eq 'active'`
    : "PartitionKey eq 'subscriber' and status eq 'active'";
  for await (const candidate of table.listEntities({ queryOptions: { filter } })) {
    if (candidate.confirmedAt > campaign.createdAt) continue;
    const previous = await find(table, partitionKey, candidate.rowKey);
    if (previous) {
      if (['accepted', 'skipped'].includes(previous.status)) counts.skipped++;
      else blocked++;
      continue;
    }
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
    const email = normalizeEmail(subscriber.email);
    if (typeof subscriber.confirmedAt !== 'number' || !Number.isFinite(subscriber.confirmedAt)
      || !email || subscriber.email !== email || hash(email) !== subscriber.rowKey
      || (recipient && email !== recipient)) throw failure('InvalidSubscriberState');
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
