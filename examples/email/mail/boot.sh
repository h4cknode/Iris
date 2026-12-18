#!/bin/sh
set -eu
umask 027
mkdir -p /mail
: >/etc/dovecot/users
: >/etc/postfix/recipients
: >/etc/postfix/owners
for u in support alice ben; do
  case "$u" in
    support) key="$SUPPORT_PASS";;
    alice) key="$ALICE_PASS";;
    ben) key="$BEN_PASS";;
  esac
  test "${#key}" = 48
  printf '%s:{PLAIN}%s\n' "$u" "$key" >>/etc/dovecot/users
  printf '%s@iris.test %s/\n' "$u" "$u" >>/etc/postfix/recipients
  printf '%s@iris.test %s\n' "$u" "$u" >>/etc/postfix/owners
  mkdir -p "/mail/$u/cur" "/mail/$u/new" "/mail/$u/tmp"
done
unset ALICE_PASS BEN_PASS SUPPORT_PASS
chown -R 5000:5000 /mail
chgrp dovecot /etc/dovecot/users
chmod 640 /etc/dovecot/users
chmod 644 /etc/postfix/recipients /etc/postfix/owners
cat >/etc/dovecot/dovecot.conf <<'CONF'
protocols = imap
listen = *
ssl = no
disable_plaintext_auth = no
auth_mechanisms = plain login
auth_username_format = %Ln
log_path = /dev/stderr
mail_location = maildir:/mail/%n
passdb {
  driver = passwd-file
  args = /etc/dovecot/users
}
userdb {
  driver = static
  args = uid=5000 gid=5000 home=/mail/%n
}
service auth {
  unix_listener /var/spool/postfix/private/auth {
    mode = 0660
    user = postfix
    group = postfix
  }
}
CONF
postconf -e 'myhostname=mail.iris.test' 'mydestination=' 'relay_domains=' 'inet_interfaces=all' 'inet_protocols=ipv4' \
  'virtual_mailbox_domains=iris.test' 'virtual_mailbox_base=/mail' 'virtual_mailbox_maps=texthash:/etc/postfix/recipients' \
  'virtual_uid_maps=static:5000' 'virtual_gid_maps=static:5000' 'message_size_limit=65536' \
  'smtpd_sasl_type=dovecot' 'smtpd_sasl_path=private/auth' 'smtpd_sasl_auth_enable=yes' \
  'smtpd_sender_login_maps=texthash:/etc/postfix/owners' 'smtpd_sender_restrictions=reject_sender_login_mismatch' \
  'smtpd_relay_restrictions=reject_unauth_destination' 'smtpd_recipient_restrictions=permit_sasl_authenticated,reject' \
  'smtpd_tls_security_level=none' 'default_transport=error:local mail only' 'maillog_file=/dev/stdout'
postconf -M 'smtp/inet=smtp inet n - n - - smtpd'
dovecot
exec postfix start-fg
