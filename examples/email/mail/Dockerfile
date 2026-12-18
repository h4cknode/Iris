FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e
RUN echo 'postfix postfix/mailname string mail.iris.test' | debconf-set-selections && \
    echo 'postfix postfix/main_mailer_type select Local only' | debconf-set-selections && \
    apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends postfix dovecot-imapd && \
    rm -rf /var/lib/apt/lists/*
COPY boot.sh /boot.sh
ENTRYPOINT ["/bin/sh","/boot.sh"]
