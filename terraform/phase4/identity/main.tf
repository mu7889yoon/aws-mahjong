terraform {
  required_version = ">= 1.10.0, < 2.0.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

variable "aws_account_id" {
  type        = string
  description = "Account that owns the Phase 4 validation environment."
}

variable "github_repository" {
  type        = string
  description = "Repository that may assume the Phase 4 deployment roles."
  default     = "mu7889yoon/aws-mahjong"
}

locals {
  github_oidc = "token.actions.githubusercontent.com"
  components  = toset(["game", "rules", "portal"])
}

provider "aws" {
  region              = "ap-northeast-1"
  allowed_account_ids = [var.aws_account_id]

  default_tags {
    tags = {
      Project     = "aws-mahjong"
      Environment = "phase4-validation"
      ManagedBy   = "Terraform"
    }
  }
}

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://${local.github_oidc}"
  client_id_list = ["sts.amazonaws.com"]
}

resource "aws_iam_role" "deploy" {
  for_each = local.components

  name                 = "aws-mahjong-phase4-${each.key}-deploy"
  max_session_duration = 3600
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRoleWithWebIdentity"
      Principal = { Federated = aws_iam_openid_connect_provider.github.arn }
      Condition = {
        StringEquals = {
          "${local.github_oidc}:aud" = "sts.amazonaws.com"
          "${local.github_oidc}:sub" = "repo:${var.github_repository}:environment:phase4-${each.key}"
        }
      }
    }]
  })
}

output "github_environments" {
  value = { for component, role in aws_iam_role.deploy : "phase4-${component}" => role.arn }
}
