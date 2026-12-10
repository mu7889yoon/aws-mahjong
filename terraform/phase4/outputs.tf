output "validation_url" {
  value = local.public_origin
}

output "custom_urls" {
  value = { for name in local.custom_hostnames : name => "https://${name}" }
}

locals {
  public_origin = "https://${aws_cloudfront_distribution.validation.domain_name}"

  release_deployment = {
    region                  = local.region
    distribution_id         = aws_cloudfront_distribution.validation.id
    site_bucket             = aws_s3_bucket.site.id
    release_bucket          = aws_s3_bucket.releases.id
    controller_function     = local.room_function_name
    release_parameter       = aws_ssm_parameter.release.name
    microvm_base_image_arn  = local.managed_base_image
    microvm_image_arn       = local.image_arn
    microvm_image_name      = local.image_name
    microvm_build_role_arn  = aws_iam_role.image_build.arn
    microvm_build_log_group = aws_cloudwatch_log_group.image_build.name
  }
}

output "release_deployment" {
  value = local.release_deployment
}
