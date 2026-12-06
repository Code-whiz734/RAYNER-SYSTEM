import { InteractionRequiredAuthError, PublicClientApplication } from '@azure/msal-browser';

const graphBase = 'https://graph.microsoft.com/v1.0';
const scopes = ['Files.Read'];
let clientPromise;

function getClient() {
  const clientId = import.meta.env.VITE_MICROSOFT_CLIENT_ID;
  if (!clientId) {
    throw new Error('OneDrive is not configured. Set VITE_MICROSOFT_CLIENT_ID in client/.env.local and restart the client.');
  }
  if (!clientPromise) {
    const tenantId = import.meta.env.VITE_MICROSOFT_TENANT_ID || 'common';
    const client = new PublicClientApplication({
      auth: {
        clientId,
        authority: `https://login.microsoftonline.com/${tenantId}`,
        redirectUri: window.location.origin
      },
      cache: { cacheLocation: 'localStorage' }
    });
    clientPromise = client.initialize().then(() => client);
  }
  return clientPromise;
}

export async function getOneDriveAccessToken(interactive = false) {
  const client = await getClient();
  let account = client.getActiveAccount() || client.getAllAccounts()[0];
  if (!account) {
    if (!interactive) throw new Error('Connect your Microsoft account to sync the OneDrive workbook.');
    const login = await client.loginPopup({ scopes });
    account = login.account;
    if (!account) throw new Error('Microsoft sign-in did not return an account.');
    client.setActiveAccount(account);
    if (login.accessToken) return login.accessToken;
  }
  try {
    const token = await client.acquireTokenSilent({ scopes, account });
    return token.accessToken;
  } catch (error) {
    if (!(error instanceof InteractionRequiredAuthError)) throw error;
    if (!interactive) throw new Error('Reconnect to OneDrive using the Sync from OneDrive button.');
    const token = await client.acquireTokenPopup({ scopes, account });
    return token.accessToken;
  }
}

async function graphFetch(url, accessToken) {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store'
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error?.message || `Microsoft Graph request failed (${response.status}).`);
  }
  return response;
}

export async function listOneDriveFolder(folderId, accessToken) {
  const select = '$select=id,name,folder,file,size,eTag,lastModifiedDateTime,parentReference';
  const initialUrl = folderId
    ? `${graphBase}/me/drive/items/${encodeURIComponent(folderId)}/children?${select}&$top=200`
    : `${graphBase}/me/drive/root/children?${select}&$top=200`;
  const items = [];
  let nextUrl = initialUrl;
  while (nextUrl) {
    const response = await graphFetch(nextUrl, accessToken);
    const page = await response.json();
    items.push(...(page.value || []));
    nextUrl = page['@odata.nextLink'] || '';
  }
  return items.filter((item) => item.folder || (item.file && item.name?.toLowerCase().endsWith('.xlsx')))
    .sort((left, right) => Number(Boolean(right.folder)) - Number(Boolean(left.folder)) || left.name.localeCompare(right.name));
}

export async function downloadOneDriveWorkbook(item, accessToken) {
  const driveId = item.parentReference?.driveId;
  if (!driveId || !item.id || !item.name?.toLowerCase().endsWith('.xlsx')) {
    throw new Error('Select an Excel .xlsx file from OneDrive.');
  }
  if (item.size > 5 * 1024 * 1024) throw new Error('The workbook must be 5 MB or smaller.');
  const url = `${graphBase}/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(item.id)}/content`;
  const response = await graphFetch(url, accessToken);
  const blob = await response.blob();
  if (blob.size > 5 * 1024 * 1024) throw new Error('The workbook must be 5 MB or smaller.');
  return {
    file: new File([blob], item.name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    source: {
      driveId,
      itemId: item.id,
      eTag: item.eTag || '',
      fileName: item.name
    }
  };
}

export async function getOneDriveWorkbookMetadata(source, accessToken) {
  const url = `${graphBase}/drives/${encodeURIComponent(source.driveId)}/items/${encodeURIComponent(source.itemId)}?$select=id,name,size,eTag,parentReference`;
  const response = await graphFetch(url, accessToken);
  return response.json();
}
