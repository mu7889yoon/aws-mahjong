variable "aws_account_id" {
  description = "AWS account that will own the Phase 4 environment."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "Specify a 12-digit AWS account ID."
  }
}

variable "controller_artifact" {
  description = "Versioned room controller ZIP in the Phase 4 release bucket. Null provisions the infrastructure before the first controller build."
  type = object({
    key        = string
    version_id = string
  })
  default = null

  validation {
    condition = var.controller_artifact == null ? true : (
      can(regex("^releases/game/[^/]+/rooms\\.zip$", var.controller_artifact.key)) &&
      length(trimspace(var.controller_artifact.version_id)) > 0
    )
    error_message = "Specify the release ZIP key (releases/game/<release>/rooms.zip) and its S3 VersionId."
  }
}

locals {
  name       = "aws-mahjong-phase4"
  ssm_prefix = "/mahjong/phase4"
  region     = "ap-northeast-1"
  account_id = var.aws_account_id
  tags = {
    Project     = "aws-mahjong"
    Environment = "phase4-validation"
    ManagedBy   = "Terraform"
  }

  room_function_name = "${local.name}-rooms"
  image_name         = "${local.name}-room"
  image_arn          = "arn:aws:lambda:${local.region}:${local.account_id}:microvm-image:${local.image_name}"
  managed_base_image = "arn:aws:lambda:${local.region}:aws:microvm-image:al2023-1"
  http_ingress       = "arn:aws:lambda:${local.region}:aws:network-connector:aws-network-connector:HTTP_INGRESS"
  build_log_group    = "/aws/lambda-microvms/${local.image_name}"
  deployment_prefixes = {
    game   = "play"
    portal = "portal"
    rules  = "rules"
  }
  controller_configured = var.controller_artifact != null
}

provider "aws" {
  region              = local.region
  allowed_account_ids = [local.account_id]

  default_tags {
    tags = local.tags
  }
}

# CloudFront requires the numbered Lambda@Edge version to be published here.
provider "aws" {
  alias               = "edge"
  region              = "us-east-1"
  allowed_account_ids = [local.account_id]

  default_tags {
    tags = local.tags
  }
}

resource "aws_s3_bucket" "site" {
  bucket = "${local.name}-site-${local.account_id}"
}

resource "aws_s3_bucket" "releases" {
  bucket = "${local.name}-releases-${local.account_id}"
}

locals {
  buckets = {
    site     = aws_s3_bucket.site.id
    releases = aws_s3_bucket.releases.id
  }
}

resource "aws_s3_bucket_public_access_block" "phase4" {
  for_each = local.buckets

  bucket                  = each.value
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "phase4" {
  for_each = local.buckets

  bucket = each.value
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_dynamodb_table" "rooms" {
  name         = "${local.name}-rooms"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "pk"

  attribute {
    name = "pk"
    type = "S"
  }

  ttl {
    attribute_name = "ttl"
    enabled        = true
  }

  point_in_time_recovery {
    enabled = true
  }
}

resource "aws_ssm_parameter" "release" {
  name  = "${local.ssm_prefix}/release"
  type  = "String"
  value = jsonencode({ current = null, previous = null })

  lifecycle {
    # Deployment owns release promotion and rollback after initialization.
    ignore_changes = [value]
  }
}
