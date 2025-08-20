# Claude Code OAuth Proxy

A comprehensive transparent proxy that enables clients supporting only API key authentication (like Cursor) to access Claude via OAuth tokens from claude-code CLI, with multi-account failover support.

## Purpose

Many AI coding assistants support the Anthropic API protocol but only accept API keys for authentication. This proxy bridges that gap by:
1. Using OAuth tokens from `claude-code` CLI to authenticate with Claude upstream
2. Supporting multiple OAuth accounts with automatic failover on rate limits
3. Providing simple API key authentication for downstream clients
4. Maintaining 100% Anthropic API compatibility - completely transparent passthrough

## Features

- 🔐 **Multi-Account Support**: Configure multiple claude-code OAuth accounts
- 🔄 **Automatic Failover**: Seamlessly switch between accounts on rate limits
- 🌐 **Complete API Coverage**: All Anthropic API endpoints supported
  - Messages API (`/v1/messages`)
  - Completions API (`/v1/complete`)
  - Models API (`/v1/models`)
  - Batch API (`/v1/messages/batches`)
  - Token Counting (`/v1/messages/count_tokens`)
  - Files API (`/v1/files`)
  - Admin/Organization endpoints
  - Workspace management
  - Experimental/Beta features
- 🔑 **Simple Auth**: API keys for downstream clients
- 💾 **Token Management**: Automatic token refresh and persistence
- 📊 **Dashboard**: Real-time status of all accounts
- ⚡ **Smart Retry**: Configurable retry with exponential backoff
- 📝 **Request Logging**: Optional request/response logging

## Architecture

```
Client (Cursor, etc) → API Key → Proxy → OAuth Account 1 → Claude API
                                    ↓         ↓ (rate limit)
                              config.json   OAuth Account 2 → Claude API
                                              ↓ (rate limit)
                                          OAuth Account 3 → Claude API
```

## Installation

### Prerequisites

- Deno 1.40+ installed
- claude-code CLI installed and authenticated

### Quick Start

#### Docker (Recommended)

1. **Clone and setup**:
```bash
git clone https://github.com/hongkongkiwi/claude-code-oai-proxy.git
cd claude-code-oai-proxy
cp .env.example .env
```

2. **Get Claude OAuth tokens**:
```bash
# Install claude-code CLI if not already installed
npm install -g @anthropic-ai/claude-code

# Authenticate to get tokens
claude auth login
```

3. **Configure tokens in `.env`**:
```bash
# Edit .env file with your tokens from claude auth status
CLAUDE_ACCESS_TOKEN_1=your_primary_access_token
CLAUDE_REFRESH_TOKEN_1=your_primary_refresh_token
```

4. **Run with Docker**:
```bash
docker-compose up -d
```

The proxy will start at `http://localhost:8000`.

#### Manual Installation (Development)

1. **Prerequisites**: Deno 1.40+ and claude-code CLI

2. **Clone repository**:
```bash
git clone https://github.com/hongkongkiwi/claude-code-oai-proxy.git
cd claude-code-oai-proxy
```

3. **Configure accounts** in `config.json`:
```json
{
  "accounts": [
    {
      "name": "primary",
      "access_token": "${CLAUDE_ACCESS_TOKEN_1}",
      "refresh_token": "${CLAUDE_REFRESH_TOKEN_1}",
      "priority": 1,
      "enabled": true
    }
  ],
  "api_keys": ["sk-ant-proxy-001", "sk-ant-proxy-002"]
}
```

4. **Set environment variables**:
```bash
export CLAUDE_ACCESS_TOKEN_1="your-access-token-1"
export CLAUDE_REFRESH_TOKEN_1="your-refresh-token-1"
```

5. **Run the proxy**:
```bash
deno run -A --unstable-kv server.ts
```

## Usage

### Configure Your Client

Configure your Anthropic API client (Cursor, Continue, etc.) with:

- **API Endpoint**: `http://localhost:8000`
- **API Key**: One of your configured API_KEYS (e.g., `sk-ant-key1`)

### API Examples

#### Messages API (Anthropic format):

```bash
curl http://localhost:8000/v1/messages \
  -H "x-api-key: sk-ant-key1" \
  -H "content-type: application/json" \
  -H "anthropic-version: 2023-06-01" \
  -d '{
    "model": "claude-3-opus-20240229",
    "max_tokens": 1024,
    "messages": [
      {"role": "user", "content": "Hello, Claude!"}
    ]
  }'
```

#### Streaming:

```bash
curl http://localhost:8000/v1/messages \
  -H "x-api-key: sk-ant-key1" \
  -H "content-type: application/json" \
  -H "anthropic-version: 2023-06-01" \
  -d '{
    "model": "claude-3-sonnet-20240229",
    "max_tokens": 1024,
    "stream": true,
    "messages": [
      {"role": "user", "content": "Write a haiku"}
    ]
  }'
```

## API Endpoints

### Core Anthropic APIs

- `POST /v1/messages` - Messages API (streaming supported)
- `POST /v1/complete` - Text Completions API (legacy)
- `POST /v1/messages/count_tokens` - Token counting

### Models API

- `GET /v1/models` - List available models
- `GET /v1/models/:model_id` - Get model details

### Batch Processing

- `POST /v1/messages/batches` - Create batch
- `GET /v1/messages/batches` - List batches
- `GET /v1/messages/batches/:id` - Get batch status
- `POST /v1/messages/batches/:id/cancel` - Cancel batch
- `GET /v1/messages/batches/:id/results` - Get batch results

### Files API

- `POST /v1/files` - Upload file
- `GET /v1/files` - List files
- `GET /v1/files/:id` - Get file info
- `DELETE /v1/files/:id` - Delete file
- `GET /v1/files/:id/content` - Download file

### Admin/Organization

- `GET /v1/organizations` - List organizations
- `GET /v1/workspaces` - List workspaces
- Plus full workspace and organization management endpoints

### Experimental

- `POST /v1/chat/completions` - OpenAI compatibility
- `POST /v1/prompt-caching/messages` - Prompt caching

### Monitoring

- `GET /` - Status dashboard
- `GET /health` - Health check
- `GET /status` - Detailed account status (requires API key)

## Configuration

### Configuration File (`config.json`)

The proxy uses a JSON configuration file with the following structure:

```json
{
  "port": 8000,
  "accounts": [
    {
      "name": "primary",
      "access_token": "${CLAUDE_ACCESS_TOKEN_1}",
      "refresh_token": "${CLAUDE_REFRESH_TOKEN_1}",
      "priority": 1,
      "enabled": true
    }
  ],
  "api_keys": ["sk-ant-proxy-001"],
  "anthropic": {
    "base_url": "https://api.anthropic.com",
    "timeout": 300000,
    "retry_attempts": 3,
    "retry_delay": 1000
  },
  "rate_limit": {
    "track": true,
    "fallover_on_429": true,
    "cooldown_minutes": 5
  },
  "logging": {
    "level": "info",
    "log_requests": false,
    "log_responses": false
  }
}
```

### Key Configuration Options

- **accounts**: Array of OAuth accounts, used in priority order
- **api_keys**: Valid API keys for downstream clients
- **retry_attempts**: Number of retry attempts on failure
- **fallover_on_429**: Automatically switch accounts on rate limit
- **cooldown_minutes**: How long to wait before retrying a rate-limited account
- **log_requests/responses**: Enable detailed logging for debugging

### Client Configuration Examples

#### Cursor
1. Go to Settings → Models
2. Add custom model
3. Set base URL: `http://localhost:8000`
4. Set API key: Your configured API key

#### Continue
1. Open config file
2. Add Anthropic provider with custom endpoint
3. Set apiBase: `http://localhost:8000`
4. Set apiKey: Your configured API key

## How It Works

1. **Authentication**: Authenticate multiple accounts with `claude-code auth`
2. **Priority System**: Accounts are used in priority order (1, 2, 3...)
3. **Automatic Failover**: On rate limit (429), automatically switches to next account
4. **Cooldown Management**: Rate-limited accounts enter cooldown period
5. **Token Refresh**: Automatic OAuth token refresh when expired
6. **Transparent Proxy**: All Anthropic API features pass through unchanged

### Rate Limit Handling

When an account hits rate limits:
1. Account marked as rate-limited for cooldown period
2. Automatically failover to next available account
3. Original account re-enabled after cooldown expires
4. All happens transparently - client sees no interruption

## Deployment

### Docker (Recommended)

The easiest way to deploy the proxy is using our pre-built Docker images from GitHub Container Registry.

#### Quick Start with Docker

1. **Create environment file**:
```bash
cp .env.example .env
# Edit .env with your Claude OAuth tokens
```

2. **Run with Docker Compose**:
```bash
docker-compose up -d
```

The proxy will be available at `http://localhost:8000`.

#### Using Pre-built Image

Pull the latest image:
```bash
docker pull ghcr.io/hongkongkiwi/claude-code-oai-proxy:latest
```

Run directly:
```bash
docker run -d \
  --name claude-proxy \
  -p 8000:8000 \
  -v $(pwd)/config.json:/app/config.json:ro \
  -v claude-proxy-data:/app/kv-data \
  -e CLAUDE_ACCESS_TOKEN_1="your_token_here" \
  -e CLAUDE_REFRESH_TOKEN_1="your_refresh_here" \
  ghcr.io/hongkongkiwi/claude-code-oai-proxy:latest
```

#### Production Docker Compose

For production deployments, use the production compose file:

```bash
docker-compose -f docker-compose.prod.yml up -d
```

**docker-compose.prod.yml** includes:
- Resource limits and reservations
- Security hardening (read-only filesystem, no new privileges)
- Enhanced logging configuration
- Health checks with longer timeouts
- Optional nginx reverse proxy setup

#### Environment Variables

Create a `.env` file (see `.env.example`):

```bash
# Primary account (required)
CLAUDE_ACCESS_TOKEN_1=your_primary_access_token
CLAUDE_REFRESH_TOKEN_1=your_primary_refresh_token

# Secondary account (optional)
CLAUDE_ACCESS_TOKEN_2=your_secondary_access_token
CLAUDE_REFRESH_TOKEN_2=your_secondary_refresh_token

# Configuration
PORT=8000
API_KEYS=sk-ant-proxy-001,sk-ant-proxy-002
```

#### Getting Claude OAuth Tokens

Use the claude-code CLI to get your tokens:

```bash
# Install claude-code CLI
npm install -g @anthropic-ai/claude-code

# Authenticate (this will give you tokens)
claude auth login

# Get token info
claude auth status
```

Copy the access_token and refresh_token to your `.env` file.

#### Available Tags

Docker images are automatically built and tagged with semantic versioning:

- `latest` - Latest stable release (non-prerelease)
- `v1.0.0` - Specific version tags (e.g., v1.0.0, v1.2.3)
- `1.0.0` - Version without 'v' prefix  
- `1.0` - Major.minor version
- `1` - Major version only (for stable releases)
- `main` - Latest from main branch
- `develop` - Latest from develop branch
- `main-abc1234` - Branch name with short SHA
- Multi-arch support: `linux/amd64`, `linux/arm64`

**Prerelease versions** (alpha, beta, rc) are tagged but don't update `latest`

#### Building from Source

For development or custom builds:

```bash
# Clone repository
git clone https://github.com/hongkongkiwi/claude-code-oai-proxy.git
cd claude-code-oai-proxy

# Build and run locally
docker-compose -f docker-compose.yml up --build
```

#### Health Checks

The container includes built-in health checks:

```bash
# Check container health
docker ps

# View health check logs
docker inspect --format='{{json .State.Health}}' claude-proxy
```

#### Logging

Logs are written to Docker's logging system:

```bash
# View logs
docker-compose logs -f proxy

# View logs with timestamps
docker-compose logs -f -t proxy
```

#### Security Considerations

The production setup includes:
- Read-only root filesystem
- No privilege escalation
- Resource limits
- Security scanning with Trivy
- Non-root user execution

#### Reverse Proxy Setup

For production with SSL, uncomment the nginx service in `docker-compose.prod.yml` and provide:

1. `nginx.conf` - Nginx configuration
2. SSL certificates in `./ssl/` directory

Example nginx configuration:
```nginx
server {
    listen 443 ssl;
    server_name your-domain.com;
    
    ssl_certificate /etc/nginx/ssl/cert.pem;
    ssl_certificate_key /etc/nginx/ssl/key.pem;
    
    location / {
        proxy_pass http://proxy:8000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }
}
```

## Monitoring

### Dashboard

Access `http://localhost:8000` to see:
- All configured accounts and their status
- Which accounts are connected
- Token expiration times
- Rate limit status
- Configuration overview

### API Status

```bash
curl http://localhost:8000/status \
  -H "x-api-key: sk-ant-proxy-001"
```

Returns detailed status of all accounts including rate limit information.

## Versioning & Releases

This project follows [Semantic Versioning](https://semver.org/) (SemVer):

- **MAJOR** version when you make incompatible API changes
- **MINOR** version when you add functionality in a backwards compatible manner  
- **PATCH** version when you make backwards compatible bug fixes
- **PRERELEASE** versions (alpha, beta, rc) for testing

### Release Process

#### Automated Releases (Recommended)

Use GitHub Actions to create releases:

1. Go to **Actions** → **Release Management** in your GitHub repository
2. Click **Run workflow**
3. Select version bump type: `patch`, `minor`, `major`, or `prerelease`
4. The workflow will:
   - Update `version.ts`
   - Run tests
   - Create and push git tag
   - Trigger Docker image build
   - Create GitHub release with changelog
   - Link to Docker images

#### Manual Releases

For local development:

```bash
# Check current version
./scripts/version.sh current

# Bump version
./scripts/version.sh bump patch    # 1.0.0 → 1.0.1
./scripts/version.sh bump minor    # 1.0.1 → 1.1.0  
./scripts/version.sh bump major    # 1.1.0 → 2.0.0
./scripts/version.sh bump prerelease  # 1.0.0 → 1.0.1-alpha.1

# Set specific version
./scripts/version.sh set 1.2.3

# Create git tag (triggers Docker build & release)
./scripts/version.sh tag
```

### Docker Image Versioning

Every tag push automatically:
1. **Builds multi-arch Docker images** (`linux/amd64`, `linux/arm64`)
2. **Pushes to GitHub Container Registry** with multiple tags
3. **Runs security scans** with Trivy
4. **Creates GitHub release** with auto-generated changelog
5. **Links Docker images** in release notes

### Release Notes

GitHub releases include:
- **Changelog** - Git commit history since last release
- **Docker image links** - Direct links to GHCR images  
- **Quick start commands** - Ready-to-run Docker commands
- **Multi-arch support** - Both AMD64 and ARM64 images
- **Security scan results** - Trivy vulnerability reports

## Contributing

Contributions are welcome! Please:

1. **Fork the repository**
2. **Create a feature branch**: `git checkout -b feature/amazing-feature`
3. **Make changes** and add tests
4. **Run tests**: `deno task test`
5. **Submit a Pull Request**

### Development Workflow

```bash
# Setup development environment
git clone https://github.com/hongkongkiwi/claude-code-oai-proxy.git
cd claude-code-oai-proxy
cp .env.example .env

# Run tests
deno task test
deno task check

# Start development server
deno task dev

# Build and test Docker image
docker-compose up --build
```

## License

MIT License - see LICENSE file for details

## Support

For issues and questions:

- **Bug Reports**: [GitHub Issues](https://github.com/hongkongkiwi/claude-code-oai-proxy/issues)
- **Feature Requests**: [GitHub Discussions](https://github.com/hongkongkiwi/claude-code-oai-proxy/discussions)  
- **Security Issues**: Please report privately via GitHub Security tab

### Status & Monitoring

- **Health Check**: `GET /health` - Service health status
- **Detailed Status**: `GET /status` - Account status (requires API key)
- **Version Info**: `GET /version` - Build and version information
- **Dashboard**: `GET /` - Web interface with real-time status